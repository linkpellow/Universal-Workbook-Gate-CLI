import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkConformanceReport(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'conformance-report',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate conformance report hash alignment without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const result = await readArtifact(ctx.config, ctx.projectRoot, 'backend', 'conformance-report');

  if ('error' in result) {
    return {
      check: 'conformance-report',
      status: 'RED',
      evidence: result.error,
      reason: 'Backend conformance report missing or invalid',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'conformance-report',
      status: 'RED',
      evidence: `Hash mismatch: report=${result.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Conformance report was run against a different contract version',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.failed > 0) {
    const failures = result.data.results
      .filter(r => r.status === 'fail')
      .map(r => `${r.method} ${r.path}: ${r.reason ?? 'failed'}`)
      .join('; ');
    return {
      check: 'conformance-report',
      status: 'RED',
      evidence: `${result.data.failed}/${result.data.total} tests failed: ${failures}`,
      reason: 'Backend does not fully conform to contract',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.total === 0) {
    return {
      check: 'conformance-report',
      status: 'RED',
      evidence: 'Conformance report has zero tests',
      reason: 'No conformance tests were executed',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'conformance-report',
    status: 'GREEN',
    evidence: `All ${result.data.passed}/${result.data.total} conformance tests passed (hash=${result.data.contract_hash})`,
    durationMs: performance.now() - start,
  };
}
