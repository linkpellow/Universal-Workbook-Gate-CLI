import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { fileExists } from '../core/evidence.js';

export async function checkContractValid(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);

  if (!(await fileExists(contractPath))) {
    return {
      check: 'contract-valid',
      status: 'RED',
      evidence: `Contract file not found: ${contractPath}`,
      reason: 'Contract file does not exist',
      durationMs: performance.now() - start,
    };
  }

  const result = await ctx.adapter.validate(contractPath);

  if (!result.valid) {
    return {
      check: 'contract-valid',
      status: 'RED',
      evidence: `Validation errors: ${result.errors.join('; ')}`,
      reason: 'Contract failed validation',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'contract-valid',
    status: 'GREEN',
    evidence: `Contract at ${ctx.config.contract.path} validates as ${ctx.config.contract.format}`,
    durationMs: performance.now() - start,
  };
}
