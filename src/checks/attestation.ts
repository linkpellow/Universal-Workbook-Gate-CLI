import type { CheckContext, CheckResult } from '../types/index.js';
import { transportFetch, TransportError } from '../transport/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkAttestation(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot verify binary attestation without expected contract hash',
      durationMs: performance.now() - start,
    };
  }

  const backendEntry = Object.entries(ctx.config.surfaces).find(([, s]) => s.type === 'backend');
  if (!backendEntry) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: 'No backend surface configured',
      reason: 'Cannot verify binary attestation without a backend surface',
      durationMs: performance.now() - start,
    };
  }

  const [, backendSurface] = backendEntry;

  if (!backendSurface.meta_endpoint) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: 'No backend surface with meta_endpoint configured',
      reason: 'Cannot verify binary attestation without meta_endpoint',
      durationMs: performance.now() - start,
    };
  }

  const attestResult = await readArtifact(
    ctx.config,
    ctx.projectRoot,
    'backend',
    'binary-attestation',
  );

  if ('error' in attestResult) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: attestResult.error,
      reason: 'binary-attestation.json artifact required for attestation check',
      durationMs: performance.now() - start,
    };
  }

  const expectedChecksum = attestResult.data.expected_binary_checksum;

  if (attestResult.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: `Artifact contract_hash ${attestResult.data.contract_hash} != expected ${ctx.contractHash}`,
      reason: 'Binary attestation was built against a different contract',
      durationMs: performance.now() - start,
    };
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
        check: 'attestation',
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
        check: 'attestation',
        status: 'RED',
        evidence: err.message,
        reason: 'Transport configuration error — missing environment variable',
        durationMs: performance.now() - start,
      };
    }
    return {
      check: 'attestation',
      status: 'RED',
      evidence: `Failed to fetch backend meta: ${String(err)}`,
      reason: 'Backend meta endpoint unreachable',
      durationMs: performance.now() - start,
    };
  }

  const liveChecksum = body.binary_checksum as string | undefined;
  const liveContractHash = body.contract_hash as string | undefined;

  if (!liveContractHash) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: 'Backend meta endpoint did not return contract_hash',
      reason: 'Backend must return contract_hash for attestation validation',
      durationMs: performance.now() - start,
    };
  }

  if (liveContractHash !== ctx.contractHash) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: `Backend meta contract_hash mismatch: live=${liveContractHash} != expected=${ctx.contractHash}`,
      reason: 'Binary attestation evidence belongs to a different contract version',
      durationMs: performance.now() - start,
    };
  }

  if (!liveChecksum) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: 'Backend meta endpoint did not return binary_checksum',
      reason: 'Backend must return binary_checksum for attestation validation',
      durationMs: performance.now() - start,
    };
  }

  if (liveChecksum !== expectedChecksum) {
    return {
      check: 'attestation',
      status: 'RED',
      evidence: `Binary checksum mismatch: live=${liveChecksum} != expected=${expectedChecksum}`,
      reason: 'Running binary does not match build artifact — possible hot-patch',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'attestation',
    status: 'GREEN',
    evidence: `Binary attestation verified: ${liveChecksum}`,
    durationMs: performance.now() - start,
  };
}
