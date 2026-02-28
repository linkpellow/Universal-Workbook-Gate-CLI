import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkAttestation } from '../../src/checks/attestation.js';
import type { CheckContext, WorkbookConfig, ContractAdapter } from '../../src/types/index.js';

const dummyAdapter: ContractAdapter = {
  format: 'openapi',
  validate: async () => ({ valid: true, errors: [] }),
  extractOperations: async () => [],
  extractErrorSchema: async () => null,
  resolveReferences: async () => [],
  extractResourceLimits: async () => [],
};

const TMP = join(import.meta.dirname, '..', '.tmp-attestation');

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: {
        backend: {
          type: 'backend',
          root: './backend',
          meta_endpoint: '/meta/contract',
          transport: { base_url: 'https://api.example.com', timeout_ms: 5000 },
        },
      },
      artifacts: { dir: './artifacts' },
      checks: { local: [], ci: [], postdeploy: [] },
      ...overrides,
    },
    projectRoot: TMP,
    contractHash: 'contract-hash',
    contractHashError: null,
    phase: 'postdeploy',
    adapter: dummyAdapter,
  };
}

describe('attestation', () => {
  const originalFetch = globalThis.fetch;

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    await rm(TMP, { recursive: true, force: true });
  });

  it('RED when no backend surface configured', async () => {
    const ctx = makeCtx({
      surfaces: {
        frontend: { type: 'frontend', root: './frontend' },
      },
    });
    const result = await checkAttestation(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('No backend surface');
  });

  it('RED when binary-attestation artifact missing', async () => {
    const result = await checkAttestation(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('binary-attestation');
  });

  it('GREEN when binary checksum matches', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'binary-attestation.json'),
      JSON.stringify({
        expected_binary_checksum: 'sha256:abc123',
        contract_hash: 'contract-hash',
        generated_at: new Date().toISOString(),
      }),
    );

    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          contract_hash: 'contract-hash',
          binary_checksum: 'sha256:abc123',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const result = await checkAttestation(makeCtx());
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('verified');
  });

  it('RED when binary checksum mismatches', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'binary-attestation.json'),
      JSON.stringify({
        expected_binary_checksum: 'sha256:expected',
        contract_hash: 'contract-hash',
        generated_at: new Date().toISOString(),
      }),
    );

    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          contract_hash: 'contract-hash',
          binary_checksum: 'sha256:different',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const result = await checkAttestation(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('mismatch');
    expect(result.reason).toContain('hot-patch');
  });

  it('RED when backend does not return binary_checksum', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'binary-attestation.json'),
      JSON.stringify({
        expected_binary_checksum: 'sha256:abc',
        contract_hash: 'contract-hash',
        generated_at: new Date().toISOString(),
      }),
    );

    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ contract_hash: 'contract-hash' }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const result = await checkAttestation(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('binary_checksum');
  });

  it('RED when backend meta contract_hash mismatches expected', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'binary-attestation.json'),
      JSON.stringify({
        expected_binary_checksum: 'sha256:abc123',
        contract_hash: 'contract-hash',
        generated_at: new Date().toISOString(),
      }),
    );

    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          contract_hash: 'different-contract-hash',
          binary_checksum: 'sha256:abc123',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const result = await checkAttestation(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('contract_hash mismatch');
  });
});
