import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkErrorShape(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);
  let errorSchema;
  try {
    errorSchema = await ctx.adapter.extractErrorSchema(contractPath);
  } catch {
    errorSchema = null;
  }

  if (!errorSchema) {
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: 'No error schema defined in contract (expected Error or ErrorResponse component)',
      reason: 'Contract must define a global error schema for non-2xx responses',
      durationMs: performance.now() - start,
    };
  }

  const conformance = await readArtifact(ctx.config, ctx.projectRoot, 'backend', 'conformance-report');
  if ('error' in conformance) {
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: conformance.error,
      reason: 'Cannot verify error shapes without conformance report',
      durationMs: performance.now() - start,
    };
  }

  const errorResults = conformance.data.results.filter(
    r => r.path.includes('error') || r.operation.includes('error'),
  );

  const failures = errorResults.filter(r => r.status === 'fail');
  if (failures.length > 0) {
    const details = failures.map(f => `${f.method} ${f.path}: ${f.reason ?? 'failed'}`).join('; ');
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: `Error shape violations: ${details}`,
      reason: 'Some error responses do not conform to the declared error schema',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'error-shape',
    status: 'GREEN',
    evidence: `Error schema defined and all tested error responses conform`,
    durationMs: performance.now() - start,
  };
}
