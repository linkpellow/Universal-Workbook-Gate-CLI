import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { checkCdnIntegrity } from '../../src/checks/cdn-integrity.js';
import type { CheckContext, WorkbookConfig, ContractAdapter } from '../../src/types/index.js';

const dummyAdapter: ContractAdapter = {
  format: 'openapi',
  validate: async () => ({ valid: true, errors: [] }),
  extractOperations: async () => [],
  extractErrorSchema: async () => null,
  resolveReferences: async () => [],
  extractResourceLimits: async () => [],
};

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: {
        frontend: {
          type: 'frontend',
          root: './frontend',
          build_manifest: {
            entry_url: 'https://app.example.com/',
          },
        },
      },
      artifacts: { dir: './artifacts' },
      checks: { local: [], ci: [], postdeploy: [] },
      ...overrides,
    },
    projectRoot: '/tmp',
    contractHash: 'abc123def456',
    phase: 'postdeploy',
    adapter: dummyAdapter,
  };
}

describe('cdn-integrity', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('GREEN when no build_manifest configured', async () => {
    const ctx = makeCtx({
      surfaces: {
        frontend: { type: 'frontend', root: './frontend' },
      },
    });
    const result = await checkCdnIntegrity(ctx);
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('skipped');
  });

  it('RED when contract hash not available', async () => {
    const ctx = makeCtx();
    ctx.contractHash = null;
    const result = await checkCdnIntegrity(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Contract hash not available');
  });

  it('RED when entry HTML has no script tags', async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (url === 'https://app.example.com/') {
        return new Response('<html><body>No scripts</body></html>', {
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const result = await checkCdnIntegrity(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('No script tags');
  });

  it('GREEN when all scripts contain contract hash', async () => {
    const hash = 'abc123def456';
    globalThis.fetch = vi.fn(async (url: string) => {
      if (url === 'https://app.example.com/') {
        return new Response(
          `<html><head><script src="/assets/main.js"></script></head></html>`,
          { headers: { 'Content-Type': 'text/html' } },
        );
      }
      if (url === 'https://app.example.com/assets/main.js') {
        return new Response(`console.log("bundle");__CONTRACT_HASH__="${hash}";`, {
          headers: { 'Content-Type': 'application/javascript' },
        });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const ctx = makeCtx();
    ctx.contractHash = hash;
    const result = await checkCdnIntegrity(ctx);
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('All 1 script(s) contain');
  });

  it('RED when script does not contain contract hash', async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (url === 'https://app.example.com/') {
        return new Response(
          `<html><head><script src="/assets/main.js"></script></head></html>`,
          { headers: { 'Content-Type': 'text/html' } },
        );
      }
      if (url === 'https://app.example.com/assets/main.js') {
        return new Response('console.log("old bundle without hash");', {
          headers: { 'Content-Type': 'application/javascript' },
        });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const result = await checkCdnIntegrity(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('missing contract_hash');
  });
});
