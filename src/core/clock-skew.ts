import type { CheckContext, CheckResult } from '../types/index.js';
import { transportFetch, TransportError } from '../transport/index.js';

const MAX_DRIFT_SECONDS = 1;

export async function checkClockSkew(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  const backendEntry = Object.entries(ctx.config.surfaces).find(([, s]) => s.type === 'backend');
  if (!backendEntry) {
    return {
      check: 'clock-skew',
      status: 'RED',
      evidence: 'No backend surface configured',
      reason: 'Cannot verify clock skew without a backend surface',
      durationMs: performance.now() - start,
    };
  }

  const [, backendSurface] = backendEntry;

  if (!backendSurface.meta_endpoint) {
    return {
      check: 'clock-skew',
      status: 'RED',
      evidence: 'No backend surface with meta_endpoint configured',
      reason: 'Cannot verify clock skew without meta_endpoint',
      durationMs: performance.now() - start,
    };
  }

  let body: Record<string, unknown>;
  let t0Ms = 0;
  let t1Ms = 0;
  try {
    t0Ms = Date.now();
    const resp = await transportFetch(
      backendSurface.meta_endpoint,
      backendSurface.transport,
      backendSurface.meta_endpoint,
    );
    t1Ms = Date.now();
    if (!resp.ok) {
      return {
        check: 'clock-skew',
        status: 'RED',
        evidence: `Backend meta endpoint returned ${resp.status}`,
        reason: 'Backend meta endpoint not reachable or erroring',
        durationMs: performance.now() - start,
      };
    }
    body = (await resp.json()) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof TransportError) {
      return {
        check: 'clock-skew',
        status: 'RED',
        evidence: err.message,
        reason: 'Transport configuration error — missing environment variable',
        durationMs: performance.now() - start,
      };
    }
    return {
      check: 'clock-skew',
      status: 'RED',
      evidence: `Failed to fetch backend meta: ${String(err)}`,
      reason: 'Backend meta endpoint unreachable',
      durationMs: performance.now() - start,
    };
  }

  const serverTimestamp = body.server_timestamp;
  if (serverTimestamp === undefined || serverTimestamp === null) {
    return {
      check: 'clock-skew',
      status: 'RED',
      evidence: 'Backend meta endpoint did not return server_timestamp',
      reason: 'Backend must return server_timestamp for clock skew validation',
      durationMs: performance.now() - start,
    };
  }

  const serverSeconds = typeof serverTimestamp === 'number'
    ? serverTimestamp
    : Number(serverTimestamp);
  if (Number.isNaN(serverSeconds)) {
    return {
      check: 'clock-skew',
      status: 'RED',
      evidence: `Invalid server_timestamp: ${String(serverTimestamp)}`,
      reason: 'server_timestamp must be a Unix timestamp (seconds)',
      durationMs: performance.now() - start,
    };
  }

  const rttMs = t1Ms - t0Ms;
  const midpointLocalSeconds = Math.floor((t0Ms + (rttMs / 2)) / 1000);
  const drift = Math.abs(serverSeconds - midpointLocalSeconds);

  if (drift > MAX_DRIFT_SECONDS) {
    return {
      check: 'clock-skew',
      status: 'RED',
      evidence: `Clock drift ${drift}s exceeds ${MAX_DRIFT_SECONDS}s (server=${serverSeconds}, midpoint_local=${midpointLocalSeconds}, rtt_ms=${rttMs})`,
      reason: 'Server time differs from local time by more than 1 second — JWT/TTL drift risk',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'clock-skew',
    status: 'GREEN',
    evidence: `Clock drift within tolerance (${drift}s; server=${serverSeconds}, midpoint_local=${midpointLocalSeconds}, rtt_ms=${rttMs})`,
    durationMs: performance.now() - start,
  };
}
