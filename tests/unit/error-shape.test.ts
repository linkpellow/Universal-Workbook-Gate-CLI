import { describe, it, expect, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkErrorShape } from '../../src/checks/error-shape.js';
import { getAdapter } from '../../src/adapters/registry.js';
import { computeDeepContractHash } from '../../src/core/hash.js';
import type { CheckContext, WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-error-shape');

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

const contractWithErrorResponses = {
  openapi: '3.0.0',
  info: { title: 'Test', version: '1.0.0' },
  paths: {
    '/users': {
      get: {
        operationId: 'listUsers',
        responses: {
          '200': { description: 'OK' },
          '400': { description: 'Bad Request' },
        },
      },
    },
  },
  components: {
    schemas: {
      Error: {
        type: 'object',
        properties: {
          code: { type: 'integer' },
          message: { type: 'string' },
        },
      },
    },
  },
};

async function writeConformanceReport(
  dir: string,
  hash: string,
  errorResults?: Array<Record<string, unknown>>,
): Promise<void> {
  await mkdir(join(dir, 'artifacts', 'backend'), { recursive: true });
  await writeFile(
    join(dir, 'artifacts', 'backend', 'conformance-report.json'),
    JSON.stringify({
      contract_hash: hash,
      total: 1,
      passed: 1,
      failed: 0,
      results: [{ operation: 'listUsers', method: 'GET', path: '/users', status: 'pass' }],
      generated_at: new Date().toISOString(),
      error_results: errorResults,
    }),
  );
}

describe('error-shape', () => {
  afterEach(async () => {
    await rm(TMP, { recursive: true, force: true });
  });

  it('RED when contract declares error responses but conformance has no error_results', async () => {
    await mkdir(TMP, { recursive: true });
    await writeFile(join(TMP, 'api.json'), JSON.stringify(contractWithErrorResponses));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writeConformanceReport(TMP, hash);

    const ctx = makeCtx();
    ctx.contractHash = hash;
    const result = await checkErrorShape(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Missing conformance error_results');
  });

  it('RED when any expected error result fails', async () => {
    await mkdir(TMP, { recursive: true });
    await writeFile(join(TMP, 'api.json'), JSON.stringify(contractWithErrorResponses));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writeConformanceReport(TMP, hash, [
      {
        operation: 'listUsers',
        method: 'GET',
        path: '/users',
        response_code: '400',
        status: 'fail',
        reason: 'missing code field',
      },
    ]);

    const ctx = makeCtx();
    ctx.contractHash = hash;
    const result = await checkErrorShape(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Error shape failures');
  });

  it('GREEN when all expected non-2xx responses are covered and pass', async () => {
    await mkdir(TMP, { recursive: true });
    await writeFile(join(TMP, 'api.json'), JSON.stringify(contractWithErrorResponses));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);
    await writeConformanceReport(TMP, hash, [
      {
        operation: 'listUsers',
        method: 'GET',
        path: '/users',
        response_code: '400',
        status: 'pass',
      },
    ]);

    const ctx = makeCtx();
    ctx.contractHash = hash;
    const result = await checkErrorShape(ctx);
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('all 1 expected');
  });

  it('supports YAML OpenAPI contracts for error schema extraction', async () => {
    await mkdir(TMP, { recursive: true });
    await writeFile(
      join(TMP, 'api.yaml'),
      [
        'openapi: 3.0.0',
        'info:',
        '  title: Test',
        '  version: 1.0.0',
        'paths:',
        '  /users:',
        '    get:',
        '      operationId: listUsers',
        '      responses:',
        "        '200':",
        '          description: OK',
        "        '400':",
        '          description: Bad Request',
        'components:',
        '  schemas:',
        '    Error:',
        '      type: object',
        '      properties:',
        '        code:',
        '          type: integer',
        '        message:',
        '          type: string',
      ].join('\n'),
      'utf-8',
    );
    const hash = await computeDeepContractHash(join(TMP, 'api.yaml'), 'openapi', []);
    await writeConformanceReport(TMP, hash, [
      {
        operation: 'listUsers',
        method: 'GET',
        path: '/users',
        response_code: '400',
        status: 'pass',
      },
    ]);

    const ctx = makeCtx({
      contract: { format: 'openapi', path: 'api.yaml' },
    });
    ctx.contractHash = hash;
    const result = await checkErrorShape(ctx);
    expect(result.status).toBe('GREEN');
  });
});
