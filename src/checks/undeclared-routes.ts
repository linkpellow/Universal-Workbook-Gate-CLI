import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import fg from 'fast-glob';
import type { CheckContext, CheckResult } from '../types/index.js';

const METHOD_PATTERNS: Array<{ method: string; re: RegExp }> = [
  { method: 'GET', re: /\.get\s*\(\s*['"`]([^'"`]+)['"`]/g },
  { method: 'POST', re: /\.post\s*\(\s*['"`]([^'"`]+)['"`]/g },
  { method: 'PUT', re: /\.put\s*\(\s*['"`]([^'"`]+)['"`]/g },
  { method: 'PATCH', re: /\.patch\s*\(\s*['"`]([^'"`]+)['"`]/g },
  { method: 'DELETE', re: /\.delete\s*\(\s*['"`]([^'"`]+)['"`]/g },
  { method: 'HEAD', re: /\.head\s*\(\s*['"`]([^'"`]+)['"`]/g },
  { method: 'OPTIONS', re: /\.options\s*\(\s*['"`]([^'"`]+)['"`]/g },
];

const ROUTER_GENERIC_RE = /router\.(get|post|put|patch|delete|head|options)\s*\(\s*['"`]([^'"`]+)['"`]/g;
const DECORATOR_RE = /@(?:Controller\(['"`]([^'"`]+)['"`]\))?[\s\S]*?@(?:(Get|Post|Put|Patch|Delete|Head|Options))\s*\(\s*['"`]?([^'"`)]*)['"`]?\s*\)/g;
const ROUTER_CHAIN_RE = /router\.route\s*\(\s*['"`]([^'"`]+)['"`]\s*\)\s*\.(get|post|put|patch|delete|head|options)\s*\(/g;

function normalizePath(path: string): string {
  const withLeading = path.startsWith('/') ? path : `/${path}`;
  return withLeading.replace(/:\w+/g, m => `{${m.slice(1)}}`);
}

function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${normalizePath(path)}`;
}

function extractDeclaredRoutes(content: string): Array<{ method: string; path: string }> {
  const routes: Array<{ method: string; path: string }> = [];

  for (const pattern of METHOD_PATTERNS) {
    pattern.re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.re.exec(content)) !== null) {
      routes.push({ method: pattern.method, path: match[1] });
    }
  }

  ROUTER_GENERIC_RE.lastIndex = 0;
  let genericMatch: RegExpExecArray | null;
  while ((genericMatch = ROUTER_GENERIC_RE.exec(content)) !== null) {
    routes.push({
      method: genericMatch[1].toUpperCase(),
      path: genericMatch[2],
    });
  }

  ROUTER_CHAIN_RE.lastIndex = 0;
  let chainMatch: RegExpExecArray | null;
  while ((chainMatch = ROUTER_CHAIN_RE.exec(content)) !== null) {
    routes.push({
      method: chainMatch[2].toUpperCase(),
      path: chainMatch[1],
    });
  }

  DECORATOR_RE.lastIndex = 0;
  let decoratorMatch: RegExpExecArray | null;
  while ((decoratorMatch = DECORATOR_RE.exec(content)) !== null) {
    const controllerPrefix = decoratorMatch[1] ?? '';
    const method = decoratorMatch[2].toUpperCase();
    const opPath = decoratorMatch[3] ?? '';
    const fullPath = `${controllerPrefix}/${opPath}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
    routes.push({ method, path: fullPath });
  }

  return routes;
}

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

  const contractRoutes = new Set(contractOps.map(op => routeKey(op.method, op.path)));

  const undeclared = new Set<string>();

  for (const [, surface] of Object.entries(ctx.config.surfaces)) {
    if (surface.type !== 'backend') continue;
    if (!surface.routes_glob) continue;

    const surfaceRoot = join(ctx.projectRoot, surface.root);
    const files = await fg(surface.routes_glob, { cwd: surfaceRoot, absolute: true });

    for (const file of files) {
      const content = await readFile(file, 'utf-8');
      const relFile = file.replace(surfaceRoot + '/', '');

      const declaredRoutes = extractDeclaredRoutes(content);
      for (const route of declaredRoutes) {
        const normalizedKey = routeKey(route.method, route.path);
        if (!contractRoutes.has(normalizedKey)) {
          undeclared.add(`${relFile}: ${normalizedKey}`);
        }
      }
    }
  }

  if (undeclared.size > 0) {
    return {
      check: 'undeclared-routes',
      status: 'RED',
      evidence: `Undeclared routes:\n${[...undeclared].sort().join('\n')}`,
      reason: `${undeclared.size} route(s) exist in code but not in contract`,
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
