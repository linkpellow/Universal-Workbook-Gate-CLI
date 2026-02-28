import type { CheckContext, CheckResult } from '../types/index.js';
import { transportFetch, TransportError } from '../transport/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkRuntimeEnv(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot verify runtime environment without expected contract hash',
      durationMs: performance.now() - start,
    };
  }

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
    if (reportResult.data.contract_hash !== ctx.contractHash) {
      return {
        check: 'runtime-env',
        status: 'RED',
        evidence: `runtime-env-report hash mismatch: report=${reportResult.data.contract_hash}, expected=${ctx.contractHash}`,
        reason: 'runtime-env-report artifact is stale for the current contract version',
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
  const liveContractHash = body.contract_hash as string | undefined;

  if (!liveContractHash) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: 'Backend meta endpoint did not return contract_hash',
      reason: 'Backend must return contract_hash for runtime-env validation',
      durationMs: performance.now() - start,
    };
  }

  if (liveContractHash !== ctx.contractHash) {
    return {
      check: 'runtime-env',
      status: 'RED',
      evidence: `Backend meta contract_hash mismatch: live=${liveContractHash} != expected=${ctx.contractHash}`,
      reason: 'Runtime metadata comes from a deployment built against a different contract',
      durationMs: performance.now() - start,
    };
  }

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
