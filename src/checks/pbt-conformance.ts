import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkPbtConformance(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  if (!ctx.contractHash) {
    return {
      check: 'pbt-conformance',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash missing',
      reason: 'Identity required for proof',
      durationMs: performance.now() - start,
    };
  }

  const result = await readArtifact(ctx.config, ctx.projectRoot, 'backend', 'pbt-report');
  if ('error' in result) {
    return {
      check: 'pbt-conformance',
      status: 'RED',
      evidence: result.error,
      reason: 'PBT artifact required',
      durationMs: performance.now() - start,
    };
  }

  const report = result.data;
  if (report.contract_hash !== ctx.contractHash) {
    return {
      check: 'pbt-conformance',
      status: 'RED',
      evidence: `Hash mismatch: report=${report.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Outdated PBT proof',
      durationMs: performance.now() - start,
    };
  }

  const threshold = ctx.config.quality?.pbt_min_scenarios ?? 100;
  if (report.total_scenarios < threshold) {
    return {
      check: 'pbt-conformance',
      status: 'RED',
      evidence: `Found ${report.total_scenarios} scenarios`,
      reason: `Below threshold of ${threshold}`,
      durationMs: performance.now() - start,
    };
  }

  const failures = report.results.filter(r => r.status === 'fail');
  if (failures.length > 0) {
    const missingSeed = failures.some(f => !f.seed);
    return {
      check: 'pbt-conformance',
      status: 'RED',
      evidence: `${failures.length} failures`,
      reason: missingSeed
        ? 'Missing seed for reproducibility'
        : 'Generative behavioral drift detected',
      durationMs: performance.now() - start,
    };
  }

  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);
  let operations;
  try {
    operations = await ctx.adapter.extractOperations(contractPath);
  } catch (err) {
    return {
      check: 'pbt-conformance',
      status: 'RED',
      evidence: `Cannot extract operations from contract: ${String(err)}`,
      reason: 'Generative proof cannot be validated without contract operation inventory',
      durationMs: performance.now() - start,
    };
  }

  const testedSet = new Set(report.operations_tested);
  const missingOps = operations.filter(op => !testedSet.has(op.id));
  if (missingOps.length > 0) {
    return {
      check: 'pbt-conformance',
      status: 'RED',
      evidence: `Missing ops: ${missingOps.map(o => o.id).join(', ')}`,
      reason: 'Generative proof must cover 100% of operations',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'pbt-conformance',
    status: 'GREEN',
    evidence: `Proven: ${report.total_scenarios} scenarios across ${operations.length} operations`,
    durationMs: performance.now() - start,
  };
}
