import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { computeDeepContractHash } from '../core/hash.js';
import { fileExists } from '../core/evidence.js';

export async function checkContractHash(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);

  if (!(await fileExists(contractPath))) {
    return {
      check: 'contract-hash',
      status: 'RED',
      evidence: `Contract file not found: ${contractPath}`,
      reason: 'Cannot compute hash — file missing',
      durationMs: performance.now() - start,
    };
  }

  try {
    const refs = await ctx.adapter.resolveReferences(contractPath);
    const hash = await computeDeepContractHash(contractPath, ctx.config.contract.format, refs);
    const verifyHash = await computeDeepContractHash(contractPath, ctx.config.contract.format, refs);

    if (hash !== verifyHash) {
      return {
        check: 'contract-hash',
        status: 'RED',
        evidence: `Hash not deterministic: ${hash} !== ${verifyHash}`,
        reason: 'Contract hash is not deterministic across reads',
        durationMs: performance.now() - start,
      };
    }

    ctx.contractHash = hash;

    const refNote = refs.length > 0 ? ` (includes ${refs.length} referenced file(s))` : '';
    return {
      check: 'contract-hash',
      status: 'GREEN',
      evidence: `contract_hash=${hash}${refNote}`,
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
