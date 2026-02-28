import { describe, it, expect, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkAuthProbing } from '../../src/checks/auth-probing.js';
import type { CheckContext, WorkbookConfig, ContractAdapter } from '../../src/types/index.js';

const dummyAdapter: ContractAdapter = {
  format: 'openapi',
  validate: async () => ({ valid: true, errors: [] }),
  extractOperations: async () => [],
  extractErrorSchema: async () => null,
  resolveReferences: async () => [],
  extractResourceLimits: async () => [],
  extractAuthProtectedOperations: async () => [
    { operation: 'getAdminUsers', path: '/admin/users', method: 'GET', required_role: 'admin' },
  ],
  extractInvariants: async () => [],
};

const TMP = join(import.meta.dirname, '..', '.tmp-auth-probing');

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: { backend: { type: 'backend', root: './backend' } },
      artifacts: { dir: './artifacts' },
      checks: { local: [], ci: [], postdeploy: [] },
      auth: {
        guest_transport: { base_url: 'https://api.example.com', timeout_ms: 5000 },
      },
      ...overrides,
    },
    projectRoot: TMP,
    contractHash: 'abc123',
    phase: 'ci',
    adapter: dummyAdapter,
  };
}

describe('auth-probing', () => {
  afterEach(async () => {
    await rm(TMP, { recursive: true, force: true });
  });

  it('GREEN when no x-required-role operations', async () => {
    const noAuthAdapter: ContractAdapter = {
      ...dummyAdapter,
      extractAuthProtectedOperations: async () => [],
    };
    const ctx = makeCtx();
    ctx.adapter = noAuthAdapter;
    const result = await checkAuthProbing(ctx);
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('skipped');
  });

  it('RED when auth config missing but contract has protected ops', async () => {
    const ctx = makeCtx({ auth: undefined });
    const result = await checkAuthProbing(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('guest_transport');
  });

  it('GREEN when conformance has passing auth_probes', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'conformance-report.json'),
      JSON.stringify({
        contract_hash: 'abc123',
        total: 1,
        passed: 1,
        failed: 0,
        results: [{ operation: 'probeBaseline', method: 'GET', path: '/probe', status: 'pass' }],
        generated_at: new Date().toISOString(),
        auth_probes: [
          { operation: 'getAdminUsers', required_role: 'admin', probe_status: 403, result: 'pass' },
        ],
      }),
    );

    const result = await checkAuthProbing(makeCtx());
    expect(result.status).toBe('GREEN');
  });

  it('RED when auth_probes missing', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'conformance-report.json'),
      JSON.stringify({
        contract_hash: 'abc123',
        total: 1,
        passed: 1,
        failed: 0,
        results: [{ operation: 'probeBaseline', method: 'GET', path: '/probe', status: 'pass' }],
        generated_at: new Date().toISOString(),
      }),
    );

    const result = await checkAuthProbing(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('auth_probes');
  });

  it('RED when auth probe failed', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'conformance-report.json'),
      JSON.stringify({
        contract_hash: 'abc123',
        total: 1,
        passed: 1,
        failed: 0,
        results: [{ operation: 'probeBaseline', method: 'GET', path: '/probe', status: 'pass' }],
        generated_at: new Date().toISOString(),
        auth_probes: [
          { operation: 'getAdminUsers', required_role: 'admin', probe_status: 200, result: 'fail' },
        ],
      }),
    );

    const result = await checkAuthProbing(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('403');
  });

  it('RED when conformance report hash mismatches expected', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'conformance-report.json'),
      JSON.stringify({
        contract_hash: 'different-hash',
        total: 1,
        passed: 1,
        failed: 0,
        results: [{ operation: 'probeBaseline', method: 'GET', path: '/probe', status: 'pass' }],
        generated_at: new Date().toISOString(),
        auth_probes: [
          { operation: 'getAdminUsers', required_role: 'admin', probe_status: 403, result: 'pass' },
        ],
      }),
    );

    const result = await checkAuthProbing(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Conformance hash mismatch');
  });
});
