import { join } from 'node:path';
import type { CheckContext, CheckResult, ResourceLimit } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

function limitKey(op: string, constraint: string): string {
  return `${op}::${constraint}`;
}

export async function checkResourceLimits(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'resource-limits',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate resource limits hash alignment without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);
  let limits: ResourceLimit[];
  try {
    limits = await ctx.adapter.extractResourceLimits(contractPath);
  } catch (err) {
    return {
      check: 'resource-limits',
      status: 'RED',
      evidence: `Cannot extract resource limits from contract: ${String(err)}`,
      reason: 'Contract resource limits unreadable',
      durationMs: performance.now() - start,
    };
  }

  if (limits.length === 0) {
    return {
      check: 'resource-limits',
      status: 'GREEN',
      evidence: 'No resource limits declared in contract — nothing to prove',
      durationMs: performance.now() - start,
    };
  }

  const result = await readArtifact(ctx.config, ctx.projectRoot, 'backend', 'resource-limits-report');

  if ('error' in result) {
    return {
      check: 'resource-limits',
      status: 'RED',
      evidence: result.error,
      reason: 'Resource limits declared in contract but no resource-limits-report artifact',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'resource-limits',
      status: 'RED',
      evidence: `Hash mismatch: report=${result.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Resource limits report was run against a different contract version',
      durationMs: performance.now() - start,
    };
  }

  const reportByKey = new Map<string, { status: string; evidence: string }>();
  for (const r of result.data.results) {
    const key = limitKey(r.operation, r.constraint);
    reportByKey.set(key, { status: r.status, evidence: r.evidence });
  }

  const failures: string[] = [];

  for (const lim of limits) {
    const key = limitKey(lim.operation, lim.constraint);
    const report = reportByKey.get(key);
    if (!report) {
      failures.push(`${lim.operation} ${lim.constraint}=${lim.limit}: no proof in report`);
    } else if (report.status === 'fail') {
      failures.push(`${lim.operation} ${lim.constraint}=${lim.limit}: ${report.evidence}`);
    }
  }

  const failedResults = result.data.results.filter(r => r.status === 'fail');
  for (const r of failedResults) {
    const key = limitKey(r.operation, r.constraint);
    if (!limits.some(l => limitKey(l.operation, l.constraint) === key)) {
      failures.push(`${r.operation} ${r.constraint}: ${r.evidence}`);
    }
  }

  if (failures.length > 0) {
    return {
      check: 'resource-limits',
      status: 'RED',
      evidence: failures.join('\n'),
      reason: `${failures.length} resource limit violation(s) or missing proof(s)`,
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'resource-limits',
    status: 'GREEN',
    evidence: `All ${limits.length} resource limit(s) proven enforced`,
    durationMs: performance.now() - start,
  };
}
