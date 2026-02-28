import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { computeDeepContractHash } from '../core/hash.js';
import { transportFetch, TransportError } from '../transport/index.js';

export async function checkHashAlignment(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);
  let expectedHash: string;
  try {
    const refs = await ctx.adapter.resolveReferences(contractPath);
    expectedHash = await computeDeepContractHash(contractPath, ctx.config.contract.format, refs);
  } catch {
    return {
      check: 'hash-alignment',
      status: 'RED',
      evidence: 'Cannot compute expected contract hash',
      reason: 'Contract file unreadable',
      durationMs: performance.now() - start,
    };
  }

  const backendEntry = Object.entries(ctx.config.surfaces).find(([, s]) => s.type === 'backend');
  if (!backendEntry) {
    return {
      check: 'hash-alignment',
      status: 'RED',
      evidence: 'No backend surface configured',
      reason: 'Cannot verify hash alignment without a backend surface',
      durationMs: performance.now() - start,
    };
  }

  const [, backendSurface] = backendEntry;

  if (!backendSurface.meta_endpoint) {
    return {
      check: 'hash-alignment',
      status: 'RED',
      evidence: 'No backend surface with meta_endpoint configured',
      reason: 'Cannot verify backend hash without meta_endpoint',
      durationMs: performance.now() - start,
    };
  }

  let backendHash: string | null = null;
  try {
    const fallbackUrl = backendSurface.meta_endpoint;
    const resp = await transportFetch(fallbackUrl, backendSurface.transport, backendSurface.meta_endpoint);
    if (!resp.ok) {
      return {
        check: 'hash-alignment',
        status: 'RED',
        evidence: `Backend meta endpoint returned ${resp.status}`,
        reason: 'Backend meta endpoint not reachable or erroring',
        durationMs: performance.now() - start,
      };
    }
    const body = (await resp.json()) as Record<string, unknown>;
    backendHash = (body.contract_hash as string) ?? null;
  } catch (err) {
    if (err instanceof TransportError) {
      return {
        check: 'hash-alignment',
        status: 'RED',
        evidence: err.message,
        reason: 'Transport configuration error — missing environment variable',
        durationMs: performance.now() - start,
      };
    }
    return {
      check: 'hash-alignment',
      status: 'RED',
      evidence: `Failed to fetch backend meta: ${String(err)}`,
      reason: 'Backend meta endpoint unreachable',
      durationMs: performance.now() - start,
    };
  }

  if (!backendHash) {
    return {
      check: 'hash-alignment',
      status: 'RED',
      evidence: 'Backend meta endpoint did not return contract_hash',
      reason: 'Missing contract_hash in backend response',
      durationMs: performance.now() - start,
    };
  }

  if (backendHash !== expectedHash) {
    return {
      check: 'hash-alignment',
      status: 'RED',
      evidence: `Hash misalignment: backend=${backendHash} != expected=${expectedHash}`,
      reason: 'Deployed services do not match the expected contract',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'hash-alignment',
    status: 'GREEN',
    evidence: `All hashes aligned: ${expectedHash}`,
    durationMs: performance.now() - start,
  };
}
