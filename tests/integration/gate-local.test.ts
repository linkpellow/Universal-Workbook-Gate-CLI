import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { loadConfig } from '../../src/config/loader.js';
import { getAdapter } from '../../src/adapters/registry.js';
import { runChecks } from '../../src/core/check-runner.js';
import { buildGateResult } from '../../src/core/verdict.js';
import { computeFileHash, computeDeepContractHash } from '../../src/core/hash.js';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const TMP = join(import.meta.dirname, '..', '.tmp-gate-local');

beforeAll(async () => {
  await mkdir(TMP, { recursive: true });
});

afterAll(async () => {
  await rm(TMP, { recursive: true, force: true });
});

describe('gate local (integration)', () => {
  it('full GREEN local gate with all artifacts present', async () => {
    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {
        '/health': { get: { operationId: 'getHealth', responses: { '200': { description: 'OK' } } } },
      },
    };
    const contractStr = JSON.stringify(contract);
    await writeFile(join(TMP, 'api.json'), contractStr);

    const hash = await computeDeepContractHash(join(TMP, 'api.json'), 'openapi', []);

    await mkdir(join(TMP, 'backend'), { recursive: true });
    await mkdir(join(TMP, 'frontend'), { recursive: true });
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await mkdir(join(TMP, 'artifacts', 'frontend'), { recursive: true });

    await writeFile(
      join(TMP, 'artifacts', 'backend', 'contract-proof.json'),
      JSON.stringify({
        contract_hash: hash,
        generator: 'openapi-gen',
        generator_version: '1.0.0',
        generated_at: new Date().toISOString(),
        files: ['types.ts', 'validators.ts'],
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
  local:
    - contract-valid
    - contract-hash
    - backend-proof
    - frontend-proof
  ci: []
  postdeploy: []
`,
    );

    const config = await loadConfig(TMP);
    const adapter = getAdapter(config.contract.format);
    const results = await runChecks(config, TMP, 'local', adapter);
    const gate = buildGateResult('local', results, hash);

    expect(gate.verdict).toBe('GREEN');
    expect(gate.results.every(r => r.status === 'GREEN')).toBe(true);
  });

  it('RED gate when backend proof hash mismatches', async () => {
    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {},
    };
    const dir = join(TMP, 'mismatch');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));

    await mkdir(join(dir, 'backend'), { recursive: true });
    await mkdir(join(dir, 'frontend'), { recursive: true });
    await mkdir(join(dir, 'artifacts', 'backend'), { recursive: true });
    await mkdir(join(dir, 'artifacts', 'frontend'), { recursive: true });

    await writeFile(
      join(dir, 'artifacts', 'backend', 'contract-proof.json'),
      JSON.stringify({
        contract_hash: 'wrong-hash-value-that-does-not-match-the-real-one-at-all-xxxxx',
        generator: 'test',
        generator_version: '1.0.0',
        generated_at: new Date().toISOString(),
        files: ['types.ts'],
      }),
    );

    await writeFile(
      join(dir, 'artifacts', 'frontend', 'contract-proof.json'),
      JSON.stringify({
        contract_hash: 'wrong-hash-value-that-does-not-match-the-real-one-at-all-xxxxx',
        generator: 'test',
        generator_version: '1.0.0',
        generated_at: new Date().toISOString(),
        files: ['client.ts'],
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
  frontend:
    type: frontend
    root: ./frontend
artifacts:
  dir: ./artifacts
checks:
  local:
    - contract-valid
    - contract-hash
    - backend-proof
    - frontend-proof
  ci: []
  postdeploy: []
`,
    );

    const config = await loadConfig(dir);
    const adapter = getAdapter(config.contract.format);
    const results = await runChecks(config, dir, 'local', adapter);
    const gate = buildGateResult('local', results, null);

    expect(gate.verdict).toBe('RED');
    const backendProof = results.find(r => r.check === 'backend-proof');
    expect(backendProof!.status).toBe('RED');
    expect(backendProof!.evidence).toContain('Hash mismatch');
  });
});
