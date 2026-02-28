import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkFrontendProof(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'frontend-proof',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate frontend proof hash alignment without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const result = await readArtifact(ctx.config, ctx.projectRoot, 'frontend', 'contract-proof');

  if ('error' in result) {
    return {
      check: 'frontend-proof',
      status: 'RED',
      evidence: result.error,
      reason: 'Frontend contract proof artifact missing or invalid',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'frontend-proof',
      status: 'RED',
      evidence: `Hash mismatch: artifact=${result.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Frontend proof was generated from a different contract version',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.files.length === 0) {
    return {
      check: 'frontend-proof',
      status: 'RED',
      evidence: 'Frontend proof lists zero generated files',
      reason: 'No client files were generated from the contract',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'frontend-proof',
    status: 'GREEN',
    evidence: `Frontend proof valid: hash=${result.data.contract_hash}, files=${result.data.files.length}, generator=${result.data.generator}@${result.data.generator_version}`,
    durationMs: performance.now() - start,
  };
}
