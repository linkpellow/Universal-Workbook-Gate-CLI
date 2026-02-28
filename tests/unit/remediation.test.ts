import { describe, it, expect, afterEach, vi } from 'vitest';
import { postRemediationWebhook } from '../../src/core/remediation.js';
import type { GateResult } from '../../src/types/index.js';

function makeGate(overrides?: Partial<GateResult>): GateResult {
  return {
    phase: 'postdeploy',
    verdict: 'RED',
    results: [
      { check: 'hash-alignment', status: 'RED', evidence: 'mismatch', reason: 'Hash drift', durationMs: 10 },
      { check: 'contract-valid', status: 'GREEN', evidence: 'ok', durationMs: 5 },
    ],
    contractHash: 'abc123',
    timestamp: '2026-02-27T12:00:00Z',
    ...overrides,
  };
}

describe('remediation', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('POSTs correct payload structure to webhook', async () => {
    let capturedBody: unknown = null;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      capturedBody = init?.body ? JSON.parse(init.body as string) : null;
      return new Response('', { status: 200 });
    }) as typeof fetch;

    const gate = makeGate();
    await postRemediationWebhook(gate, 'https://webhook.example.com/red');

    expect(capturedBody).toBeDefined();
    expect((capturedBody as Record<string, unknown>).verdict).toBe('RED');
    expect((capturedBody as Record<string, unknown>).phase).toBe('postdeploy');
    expect((capturedBody as Record<string, unknown>).contract_hash).toBe('abc123');
    expect((capturedBody as Record<string, unknown>).failed_count).toBe(1);
    expect((capturedBody as { failed_checks: unknown[] }).failed_checks).toHaveLength(1);
    expect((capturedBody as { failed_checks: { check: string }[] }).failed_checks[0].check).toBe('hash-alignment');
  });

  it('uses POST with application/json header', async () => {
    let capturedInit: RequestInit | undefined;
    globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      capturedInit = init;
      return new Response('', { status: 200 });
    }) as typeof fetch;

    await postRemediationWebhook(makeGate(), 'https://example.com');
    expect(capturedInit?.method).toBe('POST');
    expect((capturedInit?.headers as Record<string, string>)?.['Content-Type']).toBe('application/json');
  });

  it('does not throw on non-200 response', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 500 })) as typeof fetch;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(postRemediationWebhook(makeGate(), 'https://example.com')).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
