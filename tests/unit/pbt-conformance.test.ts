import { describe, it, expect, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkPbtConformance } from '../../src/checks/pbt-conformance.js';
import { getAdapter } from '../../src/adapters/registry.js';
import { computeDeepContractHash } from '../../src/core/hash.js';
import type { CheckContext, WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-pbt-conformance');

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: { backend: { type: 'backend', root: './backend' } },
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

async function writeContract(path: string, includeTwoOps = false): Promise<void> {
  const contract = {
    openapi: '3.0.0',
    info: { title: 'Test API', version: '1.0.0' },
    paths: includeTwoOps
      ? {
          '/users': { get: { operationId: 'listUsers', responses: { '200': { description: 'OK' } } } },
          '/users/create': { post: { operationId: 'createUser', responses: { '200': { description: 'OK' } } } },
        }
      : {
          '/users': { get: { operationId: 'listUsers', responses: { '200': { description: 'OK' } } } },
        },
  };
  await writeFile(path, JSON.stringify(contract));
}

async function writePbtReport(
  dir: string,
  report: {
    contract_hash: string;
    total_scenarios: number;
    operations_tested: string[];
    invariants_checked?: string[];
    results: Array<Record<string, unknown>>;
  },
): Promise<void> {
  await mkdir(join(dir, 'artifacts', 'backend'), { recursive: true });
  await writeFile(
    join(dir, 'artifacts', 'backend', 'pbt-report.json'),
    JSON.stringify({
      contract_hash: report.contract_hash,
      total_scenarios: report.total_scenarios,
      operations_tested: report.operations_tested,
      invariants_checked: report.invariants_checked ?? [],
      results: report.results,
      generated_at: new Date().toISOString(),
    }),
  );
}

describe('pbt-conformance', () => {
  afterEach(async () => {
    await rm(TMP, { recursive: true, force: true });
  });

  it('RED on missing contract hash', async () => {
    await mkdir(TMP, { recursive: true });
    await writeContract(join(TMP, 'api.json'));
    const ctx = makeCtx();
    ctx.contractHash = null;
    ctx.contractHashError = 'Contract hash unavailable';

    const result = await checkPbtConformance(ctx);
    expect(result.status).toBe('RED');
    expect(result.reason).toContain('Identity required');
  });

  it('RED on missing artifact', async () => {
    await mkdir(TMP, { recursive: true });
    await writeContract(join(TMP, 'api.json'));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    const ctx = makeCtx();
    ctx.contractHash = hash;

    const result = await checkPbtConformance(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Artifact missing');
  });

  it('RED on hash mismatch', async () => {
    await mkdir(TMP, { recursive: true });
    await writeContract(join(TMP, 'api.json'));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writePbtReport(TMP, {
      contract_hash: 'f'.repeat(64),
      total_scenarios: 100,
      operations_tested: ['listUsers'],
      results: [{ operation: 'listUsers', status: 'pass' }],
    });
    const ctx = makeCtx();
    ctx.contractHash = hash;

    const result = await checkPbtConformance(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Hash mismatch');
  });

  it('RED on below-threshold scenario count', async () => {
    await mkdir(TMP, { recursive: true });
    await writeContract(join(TMP, 'api.json'));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writePbtReport(TMP, {
      contract_hash: hash,
      total_scenarios: 50,
      operations_tested: ['listUsers'],
      results: [{ operation: 'listUsers', status: 'pass' }],
    });
    const ctx = makeCtx();
    ctx.contractHash = hash;

    const result = await checkPbtConformance(ctx);
    expect(result.status).toBe('RED');
    expect(result.reason).toContain('Below threshold');
  });

  it('RED on failing scenario without seed', async () => {
    await mkdir(TMP, { recursive: true });
    await writeContract(join(TMP, 'api.json'));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writePbtReport(TMP, {
      contract_hash: hash,
      total_scenarios: 150,
      operations_tested: ['listUsers'],
      results: [{ operation: 'listUsers', status: 'fail' }],
    });
    const ctx = makeCtx();
    ctx.contractHash = hash;

    const result = await checkPbtConformance(ctx);
    expect(result.status).toBe('RED');
    expect(result.reason).toContain('Missing seed');
  });

  it('RED on failing scenario with seed', async () => {
    await mkdir(TMP, { recursive: true });
    await writeContract(join(TMP, 'api.json'));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writePbtReport(TMP, {
      contract_hash: hash,
      total_scenarios: 150,
      operations_tested: ['listUsers'],
      results: [{ operation: 'listUsers', status: 'fail', seed: 'seed-123' }],
    });
    const ctx = makeCtx();
    ctx.contractHash = hash;

    const result = await checkPbtConformance(ctx);
    expect(result.status).toBe('RED');
    expect(result.reason).toContain('Generative behavioral drift');
  });

  it('RED on missing operation coverage', async () => {
    await mkdir(TMP, { recursive: true });
    await writeContract(join(TMP, 'api.json'), true);
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writePbtReport(TMP, {
      contract_hash: hash,
      total_scenarios: 150,
      operations_tested: ['listUsers'],
      results: [{ operation: 'listUsers', status: 'pass' }],
    });
    const ctx = makeCtx();
    ctx.contractHash = hash;

    const result = await checkPbtConformance(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Missing ops');
  });

  it('GREEN on fully valid report', async () => {
    await mkdir(TMP, { recursive: true });
    await writeContract(join(TMP, 'api.json'), true);
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writePbtReport(TMP, {
      contract_hash: hash,
      total_scenarios: 200,
      operations_tested: ['listUsers', 'createUser'],
      invariants_checked: ['Math correctness'],
      results: [
        { operation: 'listUsers', status: 'pass' },
        { operation: 'createUser', status: 'pass' },
      ],
    });
    const ctx = makeCtx();
    ctx.contractHash = hash;

    const result = await checkPbtConformance(ctx);
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('Proven');
  });
});
