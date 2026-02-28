import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkBackendProof(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'backend-proof',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate backend proof hash alignment without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const result = await readArtifact(ctx.config, ctx.projectRoot, 'backend', 'contract-proof');

  if ('error' in result) {
    return {
      check: 'backend-proof',
      status: 'RED',
      evidence: result.error,
      reason: 'Backend contract proof artifact missing or invalid',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'backend-proof',
      status: 'RED',
      evidence: `Hash mismatch: artifact=${result.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Backend proof was generated from a different contract version',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.files.length === 0) {
    return {
      check: 'backend-proof',
      status: 'RED',
      evidence: 'Backend proof lists zero generated files',
      reason: 'No files were generated from the contract',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'backend-proof',
    status: 'GREEN',
    evidence: `Backend proof valid: hash=${result.data.contract_hash}, files=${result.data.files.length}, generator=${result.data.generator}@${result.data.generator_version}`,
    durationMs: performance.now() - start,
  };
}
