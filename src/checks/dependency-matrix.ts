import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import semver from 'semver';
import type { CheckContext, CheckResult } from '../types/index.js';

async function readPackageJson(rootPath: string): Promise<Record<string, string> | null> {
  try {
    const raw = await readFile(join(rootPath, 'package.json'), 'utf-8');
    const pkg = JSON.parse(raw) as Record<string, unknown>;
    const deps = {
      ...(pkg.dependencies as Record<string, string> | undefined),
      ...(pkg.devDependencies as Record<string, string> | undefined),
    };
    return deps ?? null;
  } catch {
    return null;
  }
}

function resolveVersion(declared: string): string {
  const m = /^[\^~]?(.+)$/.exec(declared);
  return m ? m[1] : declared;
}

export async function checkDependencyMatrix(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  const matrix = ctx.config.provider_matrix;
  if (!matrix || matrix.length === 0) {
    return {
      check: 'dependency-matrix',
      status: 'GREEN',
      evidence: 'No provider_matrix configured — external pinning skipped',
      durationMs: performance.now() - start,
    };
  }

  const frontendSurface = Object.values(ctx.config.surfaces).find(s => s.type === 'frontend');
  const backendSurface = Object.values(ctx.config.surfaces).find(s => s.type === 'backend');

  const frontendDeps = frontendSurface
    ? await readPackageJson(join(ctx.projectRoot, frontendSurface.root))
    : null;
  const backendDeps = backendSurface
    ? await readPackageJson(join(ctx.projectRoot, backendSurface.root))
    : null;

  const failures: string[] = [];

  for (const entry of matrix) {
    const feVersion = frontendDeps?.[entry.frontend_package];
    if (!feVersion) {
      failures.push(`provider ${entry.provider}: frontend package "${entry.frontend_package}" not found`);
      continue;
    }

    const feResolved = resolveVersion(feVersion);
    if (!semver.valid(feResolved)) {
      failures.push(`provider ${entry.provider}: frontend "${entry.frontend_package}@${feVersion}" has invalid semver`);
      continue;
    }

    if (!semver.satisfies(feResolved, entry.required_version)) {
      failures.push(
        `provider ${entry.provider}: frontend "${entry.frontend_package}@${feResolved}" does not satisfy required "${entry.required_version}"`,
      );
    }

    if (entry.backend_env) {
      const beVersion = process.env[entry.backend_env];
      if (beVersion === undefined || beVersion === '') {
        failures.push(`provider ${entry.provider}: backend_env $${entry.backend_env} not set`);
      } else if (!semver.satisfies(beVersion, entry.required_version)) {
        failures.push(
          `provider ${entry.provider}: backend $${entry.backend_env}=${beVersion} does not satisfy required "${entry.required_version}"`,
        );
      }
      continue;
    }

    if (entry.backend_package) {
      const beVersion = backendDeps?.[entry.backend_package];
      if (!beVersion) {
        failures.push(`provider ${entry.provider}: backend package "${entry.backend_package}" not found`);
        continue;
      }

      const beResolved = resolveVersion(beVersion);
      if (!semver.valid(beResolved)) {
        failures.push(`provider ${entry.provider}: backend "${entry.backend_package}@${beVersion}" has invalid semver`);
        continue;
      }

      if (!semver.satisfies(beResolved, entry.required_version)) {
        failures.push(
          `provider ${entry.provider}: backend "${entry.backend_package}@${beResolved}" does not satisfy required "${entry.required_version}"`,
        );
      }
    }
  }

  if (failures.length > 0) {
    return {
      check: 'dependency-matrix',
      status: 'RED',
      evidence: failures.join('\n'),
      reason: `${failures.length} provider version mismatch(es)`,
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'dependency-matrix',
    status: 'GREEN',
    evidence: `All ${matrix.length} provider(s) match required versions`,
    durationMs: performance.now() - start,
  };
}
