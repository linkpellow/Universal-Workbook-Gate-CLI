import { join } from 'node:path';
import SwaggerParser from '@apidevtools/swagger-parser';
import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact } from '../core/evidence.js';

interface ErrorExpectation {
  operation: string;
  method: string;
  path: string;
  responseCode: string;
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

function isErrorResponseCode(code: string): boolean {
  const normalized = code.trim().toLowerCase();
  if (normalized === 'default') return true;
  if (/^\d{3}$/.test(normalized)) return !normalized.startsWith('2');
  if (/^[1-5]xx$/.test(normalized)) return !normalized.startsWith('2');
  return false;
}

function normalizeResponseCode(code: string): string {
  const normalized = code.trim();
  if (normalized.toLowerCase() === 'default') return 'default';
  return normalized.toUpperCase();
}

function errorKey(expectation: ErrorExpectation): string {
  return `${expectation.operation}::${expectation.method}::${expectation.path}::${expectation.responseCode}`;
}

async function collectErrorExpectations(contractPath: string): Promise<ErrorExpectation[]> {
  const api = await SwaggerParser.dereference(contractPath) as Record<string, unknown>;
  const paths = (api.paths ?? {}) as Record<string, Record<string, unknown>>;
  const expected: ErrorExpectation[] = [];

  for (const [pathStr, pathItem] of Object.entries(paths)) {
    for (const method of METHODS) {
      const op = pathItem[method] as Record<string, unknown> | undefined;
      if (!op) continue;

      const responses = op.responses as Record<string, unknown> | undefined;
      if (!responses) continue;

      const operation = (op.operationId as string) ?? `${method.toUpperCase()} ${pathStr}`;
      for (const responseCode of Object.keys(responses)) {
        if (!isErrorResponseCode(responseCode)) continue;
        expected.push({
          operation,
          method: method.toUpperCase(),
          path: pathStr,
          responseCode: normalizeResponseCode(responseCode),
        });
      }
    }
  }

  return expected
    .sort((a, b) => errorKey(a).localeCompare(errorKey(b)))
    .filter((item, index, arr) => index === 0 || errorKey(item) !== errorKey(arr[index - 1]));
}

export async function checkErrorShape(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  if (ctx.config.contract.format !== 'openapi') {
    return {
      check: 'error-shape',
      status: 'GREEN',
      evidence: `error-shape applies to openapi contracts; current format is ${ctx.config.contract.format}`,
      durationMs: performance.now() - start,
    };
  }

  if (!ctx.contractHash) {
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: ctx.contractHashError ?? 'Contract hash not available',
      reason: 'Cannot validate error-shape evidence without expected contract hash',
      durationMs: performance.now() - start,
    };
  }

  const contractPath = join(ctx.projectRoot, ctx.config.contract.path);
  let errorSchema: Awaited<ReturnType<typeof ctx.adapter.extractErrorSchema>>;
  try {
    errorSchema = await ctx.adapter.extractErrorSchema(contractPath);
  } catch (err) {
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: `Failed to parse contract for error schema: ${String(err)}`,
      reason: 'Contract parsing failed',
      durationMs: performance.now() - start,
    };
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

  let expectedErrorResponses: ErrorExpectation[];
  try {
    expectedErrorResponses = await collectErrorExpectations(contractPath);
  } catch (err) {
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: `Failed to inspect error responses in contract: ${String(err)}`,
      reason: 'Cannot determine expected non-2xx coverage from contract',
      durationMs: performance.now() - start,
    };
  }

  if (expectedErrorResponses.length === 0) {
    return {
      check: 'error-shape',
      status: 'GREEN',
      evidence: 'Error schema defined; contract declares no non-2xx/default responses',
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

  if (conformance.data.contract_hash !== ctx.contractHash) {
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: `Conformance hash mismatch: report=${conformance.data.contract_hash}, expected=${ctx.contractHash}`,
      reason: 'Error-shape evidence is stale for the current contract version',
      durationMs: performance.now() - start,
    };
  }

  const errorResults = conformance.data.error_results ?? [];
  if (errorResults.length === 0) {
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: `Missing conformance error_results for ${expectedErrorResponses.length} expected non-2xx/default response(s)`,
      reason: 'Conformance report must include explicit error_results for error-shape validation',
      durationMs: performance.now() - start,
    };
  }

  const resultByKey = new Map(
    errorResults.map(r => [errorKey({
      operation: r.operation,
      method: r.method.toUpperCase(),
      path: r.path,
      responseCode: normalizeResponseCode(r.response_code),
    }), r]),
  );

  const missing: string[] = [];
  const failures: string[] = [];
  for (const expected of expectedErrorResponses) {
    const actual = resultByKey.get(errorKey(expected));
    if (!actual) {
      missing.push(`${expected.method} ${expected.path} ${expected.responseCode} (${expected.operation})`);
      continue;
    }
    if (actual.status !== 'pass') {
      failures.push(
        `${expected.method} ${expected.path} ${expected.responseCode} (${expected.operation}): ${actual.reason ?? actual.evidence ?? 'failed'}`,
      );
    }
  }

  if (missing.length > 0 || failures.length > 0) {
    const parts: string[] = [];
    if (missing.length > 0) {
      parts.push(`Missing error_results: ${missing.join('; ')}`);
    }
    if (failures.length > 0) {
      parts.push(`Error shape failures: ${failures.join('; ')}`);
    }
    return {
      check: 'error-shape',
      status: 'RED',
      evidence: parts.join(' | '),
      reason: 'Error response conformance is incomplete or failing for declared non-2xx responses',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'error-shape',
    status: 'GREEN',
    evidence: `Error schema defined and all ${expectedErrorResponses.length} expected non-2xx/default response(s) conform`,
    durationMs: performance.now() - start,
  };
}
