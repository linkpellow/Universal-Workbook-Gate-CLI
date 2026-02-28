import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

export async function checkInvariantConformance(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  if (!ctx.contractHash) {
    return {
      check: 'invariant-conformance',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate invariant conformance against conformance artifact without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);
  const invariants = await ctx.adapter.extractInvariants(contractPath);

  if (invariants.length === 0) {
    return {
      check: 'invariant-conformance',
      status: 'GREEN',
      evidence: 'No x-invariant declarations in contract; invariant check skipped',
      durationMs: performance.now() - start,
    };
  }

  const conformanceResult = await readArtifact(
    ctx.config,
    ctx.projectRoot,
    'backend',
    'conformance-report',
  );

  if ('error' in conformanceResult) {
    return {
      check: 'invariant-conformance',
      status: 'RED',
      evidence: conformanceResult.error,
      reason: 'Conformance report required for invariant validation',
      durationMs: performance.now() - start,
    };
  }

  if (conformanceResult.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'invariant-conformance',
      status: 'RED',
      evidence: `Conformance hash mismatch: report=${conformanceResult.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Invariant conformance evidence is stale for the current contract version',
      durationMs: performance.now() - start,
    };
  }

  const invariantResults = conformanceResult.data.invariant_results ?? [];

  if (invariantResults.length === 0) {
    return {
      check: 'invariant-conformance',
      status: 'RED',
      evidence: `Contract declares ${invariants.length} invariant(s) but conformance report has no invariant_results`,
      reason: 'Conformance tests must include property-based invariant validation',
      durationMs: performance.now() - start,
    };
  }

  const resultByKey = new Map(
    invariantResults.map(r => [`${r.operation}::${r.invariant}`, r]),
  );

  for (const inv of invariants) {
    const key = `${inv.operation}::${inv.invariant_expression}`;
    const result = resultByKey.get(key);
    if (!result) {
      return {
        check: 'invariant-conformance',
        status: 'RED',
        evidence: `Missing invariant result for ${inv.operation}: "${inv.invariant_expression}"`,
        reason: 'Every x-invariant must have a corresponding invariant_results entry',
        durationMs: performance.now() - start,
      };
    }
    if (result.status !== 'pass') {
      return {
        check: 'invariant-conformance',
        status: 'RED',
        evidence: `Invariant failed for ${inv.operation}: "${inv.invariant_expression}" — ${result.evidence ?? 'no evidence'}`,
        reason: 'Property-based invariant must pass in conformance tests',
        durationMs: performance.now() - start,
      };
    }
  }

  return {
    check: 'invariant-conformance',
    status: 'GREEN',
    evidence: `All ${invariants.length} invariant(s) validated`,
    durationMs: performance.now() - start,
  };
}
