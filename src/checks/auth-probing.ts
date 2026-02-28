import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkAuthProbing(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'auth-probing',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate auth probing against conformance artifact without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);
  const protectedOps = await ctx.adapter.extractAuthProtectedOperations(contractPath);

  if (protectedOps.length === 0) {
    return {
      check: 'auth-probing',
      status: 'GREEN',
      evidence: 'No x-required-role operations in contract; auth probing skipped',
      durationMs: performance.now() - start,
    };
  }

  if (!ctx.config.auth?.guest_transport) {
    return {
      check: 'auth-probing',
      status: 'RED',
      evidence: 'Contract has x-required-role operations but auth.guest_transport is not configured',
      reason: 'Configure auth.guest_transport in workbook.yaml for unauthorized probing',
      durationMs: performance.now() - start,
    };
  }

  const conformanceResult = await readArtifact(
    ctx.config,
    ctx.projectRoot,
    'backend',
    'conformance-report',
  );

  if ('error' in conformanceResult) {
    return {
      check: 'auth-probing',
      status: 'RED',
      evidence: conformanceResult.error,
      reason: 'Conformance report required for auth probing validation',
      durationMs: performance.now() - start,
    };
  }

  if (conformanceResult.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'auth-probing',
      status: 'RED',
      evidence: `Conformance hash mismatch: report=${conformanceResult.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Auth probing evidence is stale for the current contract version',
      durationMs: performance.now() - start,
    };
  }

  const authProbes = conformanceResult.data.auth_probes ?? [];

  if (authProbes.length === 0) {
    return {
      check: 'auth-probing',
      status: 'RED',
      evidence: `Conformance report must include auth_probes for ${protectedOps.length} x-required-role operation(s)`,
      reason: 'Auth probe results missing; conformance tests must verify 403 for Guest token on admin operations',
      durationMs: performance.now() - start,
    };
  }

  const probeByOp = new Map(authProbes.map(p => [p.operation, p]));

  for (const op of protectedOps) {
    const probe = probeByOp.get(op.operation);
    if (!probe) {
      return {
        check: 'auth-probing',
        status: 'RED',
        evidence: `Missing auth probe for operation: ${op.operation} (required_role: ${op.required_role})`,
        reason: 'Every x-required-role operation must have a probe result in conformance report',
        durationMs: performance.now() - start,
      };
    }
    if (probe.result !== 'pass') {
      return {
        check: 'auth-probing',
        status: 'RED',
        evidence: `Auth probe failed for ${op.operation}: expected 403, got ${probe.probe_status}`,
        reason: 'Guest token must receive 403 Forbidden for admin-only operations',
        durationMs: performance.now() - start,
      };
    }
    if (probe.probe_status !== 403) {
      return {
        check: 'auth-probing',
        status: 'RED',
        evidence: `Auth probe for ${op.operation} returned ${probe.probe_status}; expected 403`,
        reason: 'Server must return 403 Forbidden when Guest accesses admin-only operation',
        durationMs: performance.now() - start,
      };
    }
  }

  return {
    check: 'auth-probing',
    status: 'GREEN',
    evidence: `All ${protectedOps.length} auth-protected operation(s) correctly return 403 for Guest token`,
    durationMs: performance.now() - start,
  };
}
