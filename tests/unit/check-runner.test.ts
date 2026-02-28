import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { runChecks } from '../../src/core/check-runner.js';
import { getAdapter } from '../../src/adapters/registry.js';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-runner');

function makeConfig(overrides?: Partial<WorkbookConfig>): WorkbookConfig {
  return {
    contract: { format: 'openapi', path: 'api.json' },
    surfaces: { backend: { type: 'backend', root: '.' } },
    artifacts: { dir: './artifacts' },
    checks: { local: ['contract-valid', 'contract-hash'], ci: [], postdeploy: [] },
    ...overrides,
  };
}

beforeAll(async () => {
  await mkdir(TMP, { recursive: true });
});

afterAll(async () => {
  await rm(TMP, { recursive: true, force: true });
});

describe('check-runner', () => {
  it('returns RED for phase with no checks configured', async () => {
    const config = makeConfig({ checks: { local: [], ci: [], postdeploy: [] } });
    const adapter = getAdapter('openapi');
    const results = await runChecks(config, TMP, 'local', adapter);
    expect(results.some(r => r.check === 'phase-config' && r.status === 'RED')).toBe(true);
  });

  it('returns RED for unknown check names', async () => {
    const config = makeConfig({ checks: { local: ['nonexistent-check'], ci: [], postdeploy: [] } });
    const adapter = getAdapter('openapi');
    const results = await runChecks(config, TMP, 'local', adapter);
    const unknown = results.find(r => r.check === 'nonexistent-check');
    expect(unknown).toBeDefined();
    expect(unknown!.status).toBe('RED');
    expect(unknown!.evidence).toContain('Unknown check');
  });

  it('runs contract-valid and returns RED when contract missing', async () => {
    const config = makeConfig();
    const adapter = getAdapter('openapi');
    const results = await runChecks(config, TMP, 'local', adapter);
    const validResult = results.find(r => r.check === 'contract-valid');
    expect(validResult).toBeDefined();
    expect(validResult!.status).toBe('RED');
  });

  it('runs contract-valid and returns GREEN with valid OpenAPI contract', async () => {
    const dir = join(TMP, 'valid-openapi');
    await mkdir(dir, { recursive: true });
    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {},
    };
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));

    const config = makeConfig({
      checks: { local: ['contract-valid', 'contract-hash'], ci: [], postdeploy: [] },
    });
    const adapter = getAdapter('openapi');
    const results = await runChecks(config, dir, 'local', adapter);

    const validResult = results.find(r => r.check === 'contract-valid');
    expect(validResult!.status).toBe('GREEN');

    const hashResult = results.find(r => r.check === 'contract-hash');
    expect(hashResult!.status).toBe('GREEN');
    expect(hashResult!.evidence).toContain('contract_hash=');
  });

  it('always runs cli-version check automatically', async () => {
    const dir = join(TMP, 'cli-ver');
    await mkdir(dir, { recursive: true });
    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {},
    };
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));
    await mkdir(join(dir, 'artifacts'), { recursive: true });

    const config = makeConfig({
      checks: { local: ['contract-valid'], ci: [], postdeploy: [] },
    });
    const adapter = getAdapter('openapi');
    const results = await runChecks(config, dir, 'local', adapter);

    const versionResult = results.find(r => r.check === 'cli-version');
    expect(versionResult).toBeDefined();
    expect(versionResult!.status).toBe('GREEN');
  });

  it('RED when artifact has mismatched CLI version', async () => {
    const dir = join(TMP, 'ver-mismatch');
    await mkdir(dir, { recursive: true });
    await mkdir(join(dir, 'artifacts', 'backend'), { recursive: true });
    const contract = {
      openapi: '3.0.0',
      info: { title: 'Test', version: '1.0.0' },
      paths: {},
    };
    await writeFile(join(dir, 'api.json'), JSON.stringify(contract));
    await writeFile(
      join(dir, 'artifacts', 'backend', 'contract-proof.json'),
      JSON.stringify({
        contract_hash: 'abc',
        generator: 'test',
        generator_version: '1.0',
        generated_at: new Date().toISOString(),
        files: ['x.ts'],
        workbook_cli_version: '0.0.0-does-not-exist',
      }),
    );

    const config = makeConfig({
      checks: { local: ['contract-valid'], ci: [], postdeploy: [] },
    });
    const adapter = getAdapter('openapi');
    const results = await runChecks(config, dir, 'local', adapter);

    const versionResult = results.find(r => r.check === 'cli-version');
    expect(versionResult).toBeDefined();
    expect(versionResult!.status).toBe('RED');
    expect(versionResult!.evidence).toContain('0.0.0-does-not-exist');
  });
});
