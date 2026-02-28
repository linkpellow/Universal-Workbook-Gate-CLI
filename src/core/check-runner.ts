import type { CheckContext, CheckFn, CheckResult, Phase, WorkbookConfig, ContractAdapter } from '../types/index.js';
import { join } from 'node:path';
import { checkContractValid } from '../checks/contract-valid.js';
import { checkContractHash } from '../checks/contract-hash.js';
import { checkBackendProof } from '../checks/backend-proof.js';
import { checkFrontendProof } from '../checks/frontend-proof.js';
import { checkConformanceReport } from '../checks/conformance-report.js';
import { checkForbiddenPatterns } from '../checks/forbidden-patterns.js';
import { checkHashAlignment } from '../checks/hash-alignment.js';
import { checkSmokeReport } from '../checks/smoke-report.js';
import { checkUndeclaredRoutes } from '../checks/undeclared-routes.js';
import { checkErrorShape } from '../checks/error-shape.js';
import { checkBreakingChange } from '../checks/breaking-change.js';
import { checkUsageReport } from '../checks/usage-report.js';
import { checkExceptions } from '../checks/exceptions.js';
import { checkCliVersion } from '../checks/cli-version.js';
import { checkCdnIntegrity } from '../checks/cdn-integrity.js';
import { checkResourceLimits } from '../checks/resource-limits.js';
import { checkDependencyMatrix } from '../checks/dependency-matrix.js';
import { checkClockSkew } from '../core/clock-skew.js';
import { checkRuntimeEnv } from '../checks/runtime-env.js';
import { checkAttestation } from '../checks/attestation.js';
import { checkAuthProbing } from '../checks/auth-probing.js';
import { checkInvariantConformance } from '../checks/invariant-conformance.js';
import { checkPbtConformance } from '../checks/pbt-conformance.js';
import { computeResolvedContractHash } from './hash.js';

const CHECK_REGISTRY: Record<string, CheckFn> = {
  'contract-valid': checkContractValid,
  'contract-hash': checkContractHash,
  'backend-proof': checkBackendProof,
  'frontend-proof': checkFrontendProof,
  'conformance-report': checkConformanceReport,
  'forbidden-patterns': checkForbiddenPatterns,
  'hash-alignment': checkHashAlignment,
  'smoke-report': checkSmokeReport,
  'undeclared-routes': checkUndeclaredRoutes,
  'error-shape': checkErrorShape,
  'breaking-change': checkBreakingChange,
  'usage-report': checkUsageReport,
  'exceptions': checkExceptions,
  'cdn-integrity': checkCdnIntegrity,
  'resource-limits': checkResourceLimits,
  'dependency-matrix': checkDependencyMatrix,
  'clock-skew': checkClockSkew,
  'runtime-env': checkRuntimeEnv,
  'attestation': checkAttestation,
  'auth-probing': checkAuthProbing,
  'invariant-conformance': checkInvariantConformance,
  'pbt-conformance': checkPbtConformance,
};

export async function runChecks(
  config: WorkbookConfig,
  projectRoot: string,
  phase: Phase,
  adapter: ContractAdapter,
): Promise<CheckResult[]> {
  const checksToRun = config.checks[phase];

  if (!checksToRun || checksToRun.length === 0) {
    return [{
      check: 'phase-config',
      status: 'RED',
      evidence: `No checks configured for phase "${phase}"`,
      reason: 'A phase with zero checks is not provable',
      durationMs: 0,
    }];
  }

  const ctx: CheckContext = {
    config,
    projectRoot,
    contractHash: null,
    contractHashError: null,
    phase,
    adapter,
  };

  try {
    const contractPath = join(projectRoot, config.contract.path);
    const { hash } = await computeResolvedContractHash(
      contractPath,
      config.contract.format,
      p => adapter.resolveReferences(p),
    );
    ctx.contractHash = hash;
  } catch (err) {
    ctx.contractHashError = `Failed to compute contract hash: ${String(err)}`;
  }

  const results: CheckResult[] = [];

  for (const checkName of checksToRun) {
    const fn = CHECK_REGISTRY[checkName];
    if (!fn) {
      results.push({
        check: checkName,
        status: 'RED',
        evidence: `Unknown check: "${checkName}"`,
        reason: 'Check is not registered in the check runner',
        durationMs: 0,
      });
      continue;
    }

    try {
      const result = await fn(ctx);
      results.push(result);
    } catch (err) {
      results.push({
        check: checkName,
        status: 'RED',
        evidence: `Unhandled error: ${String(err)}`,
        reason: 'Check threw an unexpected exception',
        durationMs: 0,
      });
    }
  }

  try {
    const versionResult = await checkCliVersion(ctx);
    results.push(versionResult);
  } catch (err) {
    results.push({
      check: 'cli-version',
      status: 'RED',
      evidence: `Unhandled error: ${String(err)}`,
      reason: 'CLI version check threw an unexpected exception',
      durationMs: 0,
    });
  }

  return results;
}
