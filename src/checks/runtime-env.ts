import type { CheckContext, CheckResult } from '../types/index.js';
import { transportFetch, TransportError } from '../transport/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkRuntimeEnv(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  const backendEntry = Object.entries(ctx.config.surfaces).find(([, s]) => s.type === 'backend');
  if (!backendEntry) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: 'No backend surface configured',
      reason: 'Cannot verify runtime environment without a backend surface',
      durationMs: performance.now() - start,
    };
  }

  const [, backendSurface] = backendEntry;

  if (!backendSurface.meta_endpoint) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: 'No backend surface with meta_endpoint configured',
      reason: 'Cannot verify runtime environment without meta_endpoint',
      durationMs: performance.now() - start,
    };
  }

  let expectedDigest: string | undefined;
  let expectedArch: string | undefined;

  if (ctx.config.runtime_identity) {
    expectedDigest = ctx.config.runtime_identity.container_image_digest;
    expectedArch = ctx.config.runtime_identity.os_architecture;
  } else {
    const reportResult = await readArtifact(
      ctx.config,
      ctx.projectRoot,
      'backend',
      'runtime-env-report',
    );
    if ('error' in reportResult) {
      return {
        check: 'runtime-env',
        status: 'RED',
        evidence: reportResult.error,
        reason: 'runtime_identity in config or runtime-env-report.json artifact required',
        durationMs: performance.now() - start,
      };
    }
    expectedDigest = reportResult.data.container_image_digest;
    expectedArch = reportResult.data.os_architecture;
  }

  let body: Record<string, unknown>;
  try {
    const resp = await transportFetch(
      backendSurface.meta_endpoint,
      backendSurface.transport,
      backendSurface.meta_endpoint,
    );
    if (!resp.ok) {
      return {
        check: 'runtime-env',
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
        check: 'runtime-env',
        status: 'RED',
        evidence: err.message,
        reason: 'Transport configuration error — missing environment variable',
        durationMs: performance.now() - start,
      };
    }
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: `Failed to fetch backend meta: ${String(err)}`,
      reason: 'Backend meta endpoint unreachable',
      durationMs: performance.now() - start,
    };
  }

  const liveDigest = body.container_image_digest as string | undefined;
  const liveArch = body.os_architecture as string | undefined;

  if (!liveDigest) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: 'Backend meta endpoint did not return container_image_digest',
      reason: 'Backend must return container_image_digest for runtime-env validation',
      durationMs: performance.now() - start,
    };
  }

  if (!liveArch) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: 'Backend meta endpoint did not return os_architecture',
      reason: 'Backend must return os_architecture for runtime-env validation',
      durationMs: performance.now() - start,
    };
  }

  if (liveDigest !== expectedDigest) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: `Container digest mismatch: live=${liveDigest} != expected=${expectedDigest}`,
      reason: 'Production runtime does not match build environment',
      durationMs: performance.now() - start,
    };
  }

  if (liveArch !== expectedArch) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: `OS architecture mismatch: live=${liveArch} != expected=${expectedArch}`,
      reason: 'Production runtime architecture does not match build environment',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'runtime-env',
    status: 'GREEN',
    evidence: `Runtime matches: digest=${liveDigest}, arch=${liveArch}`,
    durationMs: performance.now() - start,
  };
}
