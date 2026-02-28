import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkUsageReport(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'usage-report',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate usage report hash alignment without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const result = await readArtifact(ctx.config, ctx.projectRoot, 'frontend', 'usage-report');

  if ('error' in result) {
    return {
      check: 'usage-report',
      status: 'RED',
      evidence: result.error,
      reason: 'Frontend usage report missing or invalid',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'usage-report',
      status: 'RED',
      evidence: `Hash mismatch: report=${result.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Usage report was generated from a different contract version',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.unknown_operations.length > 0) {
    return {
      check: 'usage-report',
      status: 'RED',
      evidence: `Unknown operations used: ${result.data.unknown_operations.join(', ')}`,
      reason: 'Frontend uses operations not defined in the contract',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'usage-report',
    status: 'GREEN',
    evidence: `Frontend uses ${result.data.operations_used.length}/${result.data.operations_available.length} contract operations, zero unknown`,
    durationMs: performance.now() - start,
  };
}
