import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkRuntimeEnv } from '../../src/checks/runtime-env.js';
import type { CheckContext, WorkbookConfig, ContractAdapter } from '../../src/types/index.js';

const dummyAdapter: ContractAdapter = {
  format: 'openapi',
  validate: async () => ({ valid: true, errors: [] }),
  extractOperations: async () => [],
  extractErrorSchema: async () => null,
  resolveReferences: async () => [],
  extractResourceLimits: async () => [],
};

const TMP = join(import.meta.dirname, '..', '.tmp-runtime-env');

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

describe('runtime-env', () => {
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
    const result = await checkRuntimeEnv(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('No backend surface');
  });

  it('RED when neither runtime_identity nor runtime-env-report exists', async () => {
    const result = await checkRuntimeEnv(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toMatch(/runtime_identity|runtime-env-report/);
  });

  it('GREEN when config runtime_identity matches backend', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          contract_hash: 'contract-hash',
          container_image_digest: 'sha256:expected123',
          os_architecture: 'linux/amd64',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const ctx = makeCtx({
      runtime_identity: {
        container_image_digest: 'sha256:expected123',
        os_architecture: 'linux/amd64',
      },
    });
    const result = await checkRuntimeEnv(ctx);
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('digest');
  });

  it('RED when container digest mismatches', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          contract_hash: 'contract-hash',
          container_image_digest: 'sha256:different',
          os_architecture: 'linux/amd64',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const ctx = makeCtx({
      runtime_identity: {
        container_image_digest: 'sha256:expected123',
        os_architecture: 'linux/amd64',
      },
    });
    const result = await checkRuntimeEnv(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('digest mismatch');
  });

  it('GREEN when runtime-env-report artifact matches backend', async () => {
    await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
    await writeFile(
      join(TMP, 'artifacts', 'backend', 'runtime-env-report.json'),
      JSON.stringify({
        container_image_digest: 'sha256:build123',
        os_architecture: 'linux/amd64',
        contract_hash: 'contract-hash',
        generated_at: new Date().toISOString(),
      }),
    );

    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          contract_hash: 'contract-hash',
          container_image_digest: 'sha256:build123',
          os_architecture: 'linux/amd64',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const result = await checkRuntimeEnv(makeCtx());
    expect(result.status).toBe('GREEN');
  });

  it('RED when backend meta contract_hash mismatches expected', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          contract_hash: 'different-contract-hash',
          container_image_digest: 'sha256:expected123',
          os_architecture: 'linux/amd64',
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const ctx = makeCtx({
      runtime_identity: {
        container_image_digest: 'sha256:expected123',
        os_architecture: 'linux/amd64',
      },
    });
    const result = await checkRuntimeEnv(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('contract_hash mismatch');
  });
});
