import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkResourceLimits } from '../../src/checks/resource-limits.js';
import { getAdapter } from '../../src/adapters/registry.js';
import { computeDeepContractHash } from '../../src/core/hash.js';
import type { CheckContext, WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-resource-limits');

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: { backend: { type: 'backend', root: '.' } },
      artifacts: { dir: './artifacts' },
      checks: { local: [], ci: [], postdeploy: [] },
      ...overrides,
    },
    projectRoot: TMP,
    contractHash: null,
    contractHashError: null,
    phase: 'ci',
    adapter: getAdapter('openapi'),
  };
}

beforeAll(async () => {
  await mkdir(TMP, { recursive: true });
});

afterAll(async () => {
  await rm(TMP, { recursive: true, force: true });
});

describe('resource-limits', () => {
  it('GREEN when no resource limits in contract', async () => {
    const dir = join(TMP, 'no-limits');
    await mkdir(dir, { recursive: true });
    await mkdir(join(dir, 'artifacts', 'backend'), { recursive: true });

    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: { '/users': { get: { operationId: 'listUsers', responses: { '200': { description: 'OK' } } } } },
    };
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));
    const hash = await computeDeepContractHash(join(dir, 'api.json'), 'openapi', []);

    const ctx = makeCtx();
    ctx.projectRoot = dir;
    ctx.contractHash = hash;
    const result = await checkResourceLimits(ctx);

    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('No resource limits declared');
  });

  it('RED when limits exist but no report', async () => {
    const dir = join(TMP, 'no-report');
    await mkdir(dir, { recursive: true });

    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {
        '/users': {
          get: {
            operationId: 'listUsers',
            'x-max-items': 100,
            responses: { '200': { description: 'OK' } },
          },
        },
      },
    };
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));

    const ctx = makeCtx();
    ctx.projectRoot = dir;
    ctx.contractHash = await computeDeepContractHash(join(dir, 'api.json'), 'openapi', []);

    const result = await checkResourceLimits(ctx);

    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('resource-limits-report');
  });

  it('GREEN when report proves all limits enforced', async () => {
    const dir = join(TMP, 'pass');
    await mkdir(dir, { recursive: true });
    await mkdir(join(dir, 'artifacts', 'backend'), { recursive: true });

    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {
        '/users': {
          get: {
            operationId: 'listUsers',
            'x-max-items': 100,
            'x-timeout-ms': 2000,
            responses: { '200': { description: 'OK' } },
          },
        },
      },
    };
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));
    const hash = await computeDeepContractHash(join(dir, 'api.json'), 'openapi', []);

    await writeFile(
      join(dir, 'artifacts', 'backend', 'resource-limits-report.json'),
      JSON.stringify({
        contract_hash: hash,
        results: [
          { operation: 'listUsers', path: '/users', constraint: 'x-max-items', limit: 100, status: 'pass', evidence: 'Truncated at 100' },
          { operation: 'listUsers', path: '/users', constraint: 'x-timeout-ms', limit: 2000, status: 'pass', evidence: 'Completed in 50ms' },
        ],
        generated_at: new Date().toISOString(),
      }),
    );

    const ctx = makeCtx();
    ctx.projectRoot = dir;
    ctx.contractHash = hash;

    const result = await checkResourceLimits(ctx);

    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('All 2 resource limit(s)');
  });

  it('RED when report has fail for a limit', async () => {
    const dir = join(TMP, 'fail');
    await mkdir(dir, { recursive: true });
    await mkdir(join(dir, 'artifacts', 'backend'), { recursive: true });

    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {
        '/users': {
          get: {
            operationId: 'listUsers',
            'x-max-items': 100,
            responses: { '200': { description: 'OK' } },
          },
        },
      },
    };
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));
    const hash = await computeDeepContractHash(join(dir, 'api.json'), 'openapi', []);

    await writeFile(
      join(dir, 'artifacts', 'backend', 'resource-limits-report.json'),
      JSON.stringify({
        contract_hash: hash,
        results: [
          { operation: 'listUsers', path: '/users', constraint: 'x-max-items', limit: 100, status: 'fail', evidence: 'Returned 150 items' },
        ],
        generated_at: new Date().toISOString(),
      }),
    );

    const ctx = makeCtx();
    ctx.projectRoot = dir;
    ctx.contractHash = hash;

    const result = await checkResourceLimits(ctx);

    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Returned 150 items');
  });
});
