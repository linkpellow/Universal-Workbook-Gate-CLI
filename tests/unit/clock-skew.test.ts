import { describe, it, expect, afterEach, vi } from 'vitest';
import { checkClockSkew } from '../../src/core/clock-skew.js';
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
    projectRoot: '/tmp',
    contractHash: null,
    phase: 'postdeploy',
    adapter: dummyAdapter,
  };
}

describe('clock-skew', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('RED when no backend surface configured', async () => {
    const ctx = makeCtx({
      surfaces: {
        frontend: { type: 'frontend', root: './frontend' },
      },
    });
    const result = await checkClockSkew(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('No backend surface');
  });

  it('RED when no meta_endpoint configured', async () => {
    const ctx = makeCtx({
      surfaces: {
        backend: {
          type: 'backend',
          root: './backend',
          transport: { base_url: 'https://api.example.com', timeout_ms: 5000 },
        },
      },
    });
    const result = await checkClockSkew(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('meta_endpoint');
  });

  it('RED when meta endpoint returns non-200', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 500 })) as typeof fetch;
    const result = await checkClockSkew(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('500');
  });

  it('RED when meta endpoint does not return server_timestamp', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ contract_hash: 'abc123' }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as typeof fetch;
    const result = await checkClockSkew(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('server_timestamp');
  });

  it('RED when server_timestamp is invalid', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ contract_hash: 'abc', server_timestamp: 'not-a-number' }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    ) as typeof fetch;
    const result = await checkClockSkew(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Invalid');
  });

  it('RED when clock drift exceeds 1 second', async () => {
    const now = Math.floor(Date.now() / 1000);
    const serverTime = now + 5; // 5 seconds ahead
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ contract_hash: 'abc', server_timestamp: serverTime }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;
    const result = await checkClockSkew(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('drift');
    expect(result.reason).toContain('1 second');
  });

  it('GREEN when high RTT is midpoint-compensated', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ contract_hash: 'abc', server_timestamp: 1002 }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockImplementationOnce(() => 1_000_000);
    nowSpy.mockImplementationOnce(() => 1_004_900);
    nowSpy.mockImplementation(() => 1_004_900);

    const result = await checkClockSkew(makeCtx());
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('rtt_ms=4900');
    expect(result.evidence).toContain('midpoint_local=1002');
  });

  it('RED when drift remains high after midpoint compensation', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ contract_hash: 'abc', server_timestamp: 1006 }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;

    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockImplementationOnce(() => 1_000_000);
    nowSpy.mockImplementationOnce(() => 1_004_900);
    nowSpy.mockImplementation(() => 1_004_900);

    const result = await checkClockSkew(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('midpoint_local=1002');
    expect(result.evidence).toContain('rtt_ms=4900');
  });

  it('GREEN when clock drift within 1 second', async () => {
    const now = Math.floor(Date.now() / 1000);
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ contract_hash: 'abc', server_timestamp: now }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    ) as typeof fetch;
    const result = await checkClockSkew(makeCtx());
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('within tolerance');
  });
});
