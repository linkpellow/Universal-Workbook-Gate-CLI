import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkSmokeReport(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'smoke-report',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate smoke report hash alignment without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const result = await readArtifact(ctx.config, ctx.projectRoot, 'smoke', 'smoke-report');

  if ('error' in result) {
    return {
      check: 'smoke-report',
      status: 'RED',
      evidence: result.error,
      reason: 'Smoke report missing or invalid',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'smoke-report',
      status: 'RED',
      evidence: `Hash mismatch: report=${result.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Smoke report was run against a different contract version',
      durationMs: performance.now() - start,
    };
  }

  const failures = result.data.critical_paths.filter(p => p.status === 'fail');
  if (failures.length > 0) {
    const details = failures
      .map(f => {
        const failedSteps = f.steps
          .filter(s => s.status === 'fail')
          .map(s => `${s.operation}: ${s.reason ?? 'failed'}`)
          .join(', ');
        return `${f.name}: ${failedSteps}`;
      })
      .join('; ');
    return {
      check: 'smoke-report',
      status: 'RED',
      evidence: `${failures.length} critical path(s) failed: ${details}`,
      reason: 'Critical path smoke tests failed',
      durationMs: performance.now() - start,
    };
  }

  if (result.data.critical_paths.length === 0) {
    return {
      check: 'smoke-report',
      status: 'RED',
      evidence: 'Smoke report contains zero critical paths',
      reason: 'No critical paths were tested',
      durationMs: performance.now() - start,
    };
  }

  const configuredCriticalPaths = ctx.config.critical_paths ?? [];
  if (configuredCriticalPaths.length > 0) {
    const reportByName = new Map(result.data.critical_paths.map(p => [p.name, p]));
    const coverageFailures: string[] = [];

    for (const configuredPath of configuredCriticalPaths) {
      const observed = reportByName.get(configuredPath.name);
      if (!observed) {
        coverageFailures.push(`Missing critical path in report: ${configuredPath.name}`);
        continue;
      }

      const observedOps = observed.steps.map(s => s.operation);
      let observedIndex = 0;
      for (const expectedStep of configuredPath.steps) {
        while (observedIndex < observedOps.length && observedOps[observedIndex] !== expectedStep) {
          observedIndex += 1;
        }
        if (observedIndex >= observedOps.length) {
          coverageFailures.push(
            `Critical path "${configuredPath.name}" missing expected step in order: ${expectedStep}`,
          );
          break;
        }
        observedIndex += 1;
      }
    }

    if (coverageFailures.length > 0) {
      return {
        check: 'smoke-report',
        status: 'RED',
        evidence: coverageFailures.join('; '),
        reason: 'Smoke report does not cover configured critical_paths',
        durationMs: performance.now() - start,
      };
    }
  }

  return {
    check: 'smoke-report',
    status: 'GREEN',
    evidence: `All ${result.data.critical_paths.length} critical path(s) passed`,
    durationMs: performance.now() - start,
  };
}
