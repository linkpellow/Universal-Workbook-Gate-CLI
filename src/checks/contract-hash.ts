import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { computeResolvedContractHash } from '../core/hash.js';

export async function checkContractHash(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);

  if (!ctx.contractHash) {
    return {
      check: 'contract-hash',
      status: 'RED',
      evidence: ctx.contractHashError ?? `Cannot compute contract hash for ${contractPath}`,
      reason: 'Failed to precompute contract hash',
      durationMs: performance.now() - start,
    };
  }

  try {
    const { hash: verifyHash, references } = await computeResolvedContractHash(
      contractPath,
      ctx.config.contract.format,
      p => ctx.adapter.resolveReferences(p),
    );
    if (ctx.contractHash !== verifyHash) {
      return {
        check: 'contract-hash',
        status: 'RED',
        evidence: `Hash not deterministic: ${ctx.contractHash} !== ${verifyHash}`,
        reason: 'Contract hash is not deterministic across reads',
        durationMs: performance.now() - start,
      };
    }

    const refNote = references.length > 0
      ? ` (includes ${references.length} referenced file(s))`
      : '';
    return {
      check: 'contract-hash',
      status: 'GREEN',
      evidence: `contract_hash=${ctx.contractHash}${refNote}`,
      durationMs: performance.now() - start,
    };
  } catch (err) {
    return {
      check: 'contract-hash',
      status: 'RED',
      evidence: String(err),
      reason: 'Failed to compute contract hash',
      durationMs: performance.now() - start,
    };
  }
}
