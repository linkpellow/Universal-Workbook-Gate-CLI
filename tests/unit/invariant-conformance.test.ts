import { describe, it, expect, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkInvariantConformance } from '../../src/checks/invariant-conformance.js';
import type { CheckContext, WorkbookConfig, ContractAdapter } from '../../src/types/index.js';

const dummyAdapter: ContractAdapter = {
  format: 'openapi',
  validate: async () => ({ valid: true, errors: [] }),
  extractOperations: async () => [],
  extractErrorSchema: async () => null,
  resolveReferences: async () => [],
  extractResourceLimits: async () => [],
  extractAuthProtectedOperations: async () => [],
  extractInvariants: async () => [
    { operation: 'getOrder', path: '/order/:id', invariant_expression: 'total == price * quantity', scope: 'response' },
  ],
};

const TMP = join(import.meta.dirname, '..', '.tmp-invariant');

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
    contractHash: 'abc123',
    phase: 'ci',
    adapter: dummyAdapter,
  };
}

describe('invariant-conformance', () => {
  afterEach(async () => {
    await rm(TMP, { recursive: true, force: true });
  });

  it('GREEN when no invariants in contract', async () => {
    const noInvAdapter: ContractAdapter = {
      ...dummyAdapter,
      extractInvariants: async () => [],
    };
    const ctx = makeCtx();
    ctx.adapter = noInvAdapter;
    const result = await checkInvariantConformance(ctx);
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('skipped');
  });

  it('GREEN when all invariants pass', async () => {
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
        invariant_results: [
          { operation: 'getOrder', invariant: 'total == price * quantity', status: 'pass', evidence: '100 samples' },
        ],
      }),
    );

    const result = await checkInvariantConformance(makeCtx());
    expect(result.status).toBe('GREEN');
  });

  it('RED when invariant_results missing', async () => {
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

    const result = await checkInvariantConformance(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('invariant_results');
  });

  it('RED when invariant fails', async () => {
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
        invariant_results: [
          { operation: 'getOrder', invariant: 'total == price * quantity', status: 'fail', evidence: 'mismatch' },
        ],
      }),
    );

    const result = await checkInvariantConformance(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('failed');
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
        invariant_results: [
          { operation: 'getOrder', invariant: 'total == price * quantity', status: 'pass', evidence: '100 samples' },
        ],
      }),
    );

    const result = await checkInvariantConformance(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Conformance hash mismatch');
  });
});
