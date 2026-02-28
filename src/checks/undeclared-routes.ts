import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import fg from 'fast-glob';
import type { CheckContext, CheckResult } from '../types/index.js';

const ROUTE_PATTERNS = [
  /\.get\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\.post\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\.put\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\.patch\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\.delete\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /router\.\w+\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /@(?:Get|Post|Put|Patch|Delete)\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
];

export async function checkUndeclaredRoutes(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  let contractOps;
  try {
    const contractPath = join(ctx.projectRoot, ctx.config.contract.path);
    contractOps = await ctx.adapter.extractOperations(contractPath);
  } catch (err) {
    return {
      check: 'undeclared-routes',
      status: 'RED',
      evidence: `Cannot extract operations from contract: ${String(err)}`,
      reason: 'Contract operations unreadable',
      durationMs: performance.now() - start,
    };
  }

  const contractPaths = new Set(contractOps.map(op => op.path));

  const undeclared: string[] = [];

  for (const [, surface] of Object.entries(ctx.config.surfaces)) {
    if (surface.type !== 'backend') continue;
    if (!surface.routes_glob) continue;

    const surfaceRoot = join(ctx.projectRoot, surface.root);
    const files = await fg(surface.routes_glob, { cwd: surfaceRoot, absolute: true });

    for (const file of files) {
      const content = await readFile(file, 'utf-8');
      const relFile = file.replace(surfaceRoot + '/', '');

      for (const pattern of ROUTE_PATTERNS) {
        pattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(content)) !== null) {
          const route = match[1];
          const normalized = route.startsWith('/') ? route : `/${route}`;
          const paramNormalized = normalized.replace(/:\w+/g, (m) => `{${m.slice(1)}}`);

          if (!contractPaths.has(normalized) && !contractPaths.has(paramNormalized)) {
            undeclared.push(`${relFile}: ${normalized}`);
          }
        }
      }
    }
  }

  if (undeclared.length > 0) {
    return {
      check: 'undeclared-routes',
      status: 'RED',
      evidence: `Undeclared routes:\n${undeclared.join('\n')}`,
      reason: `${undeclared.length} route(s) exist in code but not in contract`,
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'undeclared-routes',
    status: 'GREEN',
    evidence: 'All backend routes are declared in the contract',
    durationMs: performance.now() - start,
  };
}
