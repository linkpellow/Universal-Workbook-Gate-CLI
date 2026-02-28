import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { loadConfig } from '../../src/config/loader.js';
import { getAdapter } from '../../src/adapters/registry.js';
import { runChecks } from '../../src/core/check-runner.js';
import { buildGateResult } from '../../src/core/verdict.js';
import { computeDeepContractHash } from '../../src/core/hash.js';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const TMP = join(import.meta.dirname, '..', '.tmp-gate-ci');

beforeAll(async () => {
  await mkdir(TMP, { recursive: true });
});

afterAll(async () => {
  await rm(TMP, { recursive: true, force: true });
});

describe('gate ci (integration)', () => {
  it('full GREEN CI gate with all evidence artifacts', async () => {
    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test API', version: '1.0.0' },
      paths: {
        '/users': {
          get: {
            operationId: 'listUsers',
            responses: { '200': { description: 'OK' } },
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

    await writeFile(join(TMP, 'api.json'), JSON.stringify(contract));
    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);

    await mkdir(join(TMP, 'backend'), { recursive: true });
    await mkdir(join(TMP, 'frontend'), { recursive: true });
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await mkdir(join(TMP, 'artifacts', 'frontend'), { recursive: true });
    await mkdir(join(TMP, 'artifacts', 'smoke'), { recursive: true });

    await writeFile(
      join(TMP, 'artifacts', 'backend', 'contract-proof.json'),
      JSON.stringify({
        contract_hash: hash,
        generator: 'openapi-gen',
        generator_version: '1.0.0',
        generated_at: new Date().toISOString(),
        files: ['types.ts'],
      }),
    );

    await writeFile(
      join(TMP, 'artifacts', 'frontend', 'contract-proof.json'),
      JSON.stringify({
        contract_hash: hash,
        generator: 'openapi-client',
        generator_version: '1.0.0',
        generated_at: new Date().toISOString(),
        files: ['client.ts'],
      }),
    );

    await writeFile(
      join(TMP, 'artifacts', 'backend', 'conformance-report.json'),
      JSON.stringify({
        contract_hash: hash,
        total: 1,
        passed: 1,
        failed: 0,
        results: [
          { operation: 'listUsers', method: 'GET', path: '/users', status: 'pass' },
        ],
        generated_at: new Date().toISOString(),
      }),
    );

    await writeFile(
      join(TMP, 'artifacts', 'frontend', 'usage-report.json'),
      JSON.stringify({
        contract_hash: hash,
        operations_used: ['listUsers'],
        operations_available: ['listUsers'],
        unknown_operations: [],
        generated_at: new Date().toISOString(),
      }),
    );

    await writeFile(
      join(TMP, 'artifacts', 'backend', 'pbt-report.json'),
      JSON.stringify({
        contract_hash: hash,
        total_scenarios: 1000,
        operations_tested: ['listUsers'],
        invariants_checked: ['shape'],
        results: [{ operation: 'listUsers', status: 'pass' }],
        generated_at: new Date().toISOString(),
      }),
    );

    await writeFile(
      join(TMP, 'artifacts', 'smoke', 'smoke-report.json'),
      JSON.stringify({
        contract_hash: hash,
        critical_paths: [
          {
            name: 'List users',
            status: 'pass',
            steps: [{ operation: 'GET /users', status: 'pass', response_code: 200 }],
          },
        ],
        generated_at: new Date().toISOString(),
      }),
    );

    await writeFile(
      join(TMP, 'workbook.yaml'),
      `
contract:
  format: openapi
  path: api.json
surfaces:
  backend:
    type: backend
    root: ./backend
  frontend:
    type: frontend
    root: ./frontend
artifacts:
  dir: ./artifacts
checks:
  local: []
  ci:
    - contract-valid
    - contract-hash
    - backend-proof
    - frontend-proof
    - conformance-report
    - usage-report
    - smoke-report
    - pbt-conformance
    - error-shape
  postdeploy: []
`,
    );

    const config = await loadConfig(TMP);
    const adapter = getAdapter(config.contract.format);
    const results = await runChecks(config, TMP, 'ci', adapter);
    const gate = buildGateResult('ci', results, hash);

    expect(gate.verdict).toBe('GREEN');
    for (const r of gate.results) {
      expect(r.status).toBe('GREEN');
    }
  });

  it('RED when pbt-conformance has insufficient scenarios', async () => {
    const dir = join(TMP, 'fail-pbt');
    await mkdir(dir, { recursive: true });

    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: { '/a': { get: { operationId: 'getA', responses: { '200': { description: 'OK' } } } } },
    };
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));
    const hash = await computeDeepContractHash(join(dir, 'api.json'), 'openapi', []);

    await mkdir(join(dir, 'backend'), { recursive: true });
    await mkdir(join(dir, 'artifacts', 'backend'), { recursive: true });

    await writeFile(
      join(dir, 'artifacts', 'backend', 'pbt-report.json'),
      JSON.stringify({
        contract_hash: hash,
        total_scenarios: 10,
        operations_tested: ['getA'],
        invariants_checked: ['shape'],
        results: [{ operation: 'getA', status: 'pass' }],
        generated_at: new Date().toISOString(),
      }),
    );

    await writeFile(
      join(dir, 'workbook.yaml'),
      `
contract:
  format: openapi
  path: api.json
surfaces:
  backend:
    type: backend
    root: ./backend
artifacts:
  dir: ./artifacts
checks:
  local: []
  ci:
    - pbt-conformance
  postdeploy: []
`,
    );

    const config = await loadConfig(dir);
    const adapter = getAdapter(config.contract.format);
    const results = await runChecks(config, dir, 'ci', adapter);
    const gate = buildGateResult('ci', results, hash);

    expect(gate.verdict).toBe('RED');
    const pbt = results.find(r => r.check === 'pbt-conformance');
    expect(pbt!.status).toBe('RED');
    expect(pbt!.reason).toContain('Below threshold');
  });
});
