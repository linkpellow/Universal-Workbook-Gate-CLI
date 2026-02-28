import type { CheckResult, GateResult, Phase, Verdict } from '../types/index.js';

export function computeVerdict(results: CheckResult[]): Verdict {
  if (results.length === 0) return 'RED';
  return results.every(r => r.status === 'GREEN') ? 'GREEN' : 'RED';
}

export function buildGateResult(
  phase: Phase,
  results: CheckResult[],
  contractHash: string | null,
): GateResult {
  return {
    phase,
    verdict: computeVerdict(results),
    results,
    contractHash,
    timestamp: new Date().toISOString(),
  };
}
