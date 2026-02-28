import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import fg from 'fast-glob';
import ts from 'typescript';
import type { CheckContext, CheckResult } from '../types/index.js';

const NETWORK_GLOBALS = new Set([
  'fetch', 'XMLHttpRequest', 'ActiveXObject',
]);

const NETWORK_MODULES = new Set([
  'axios', 'got', 'node-fetch', 'undici', 'ky', 'superagent', 'request',
]);

interface Violation {
  file: string;
  line: number;
  description: string;
}

function analyzeFileAST(
  content: string,
  filePath: string,
  generatedClientModule: string | undefined,
): Violation[] {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
  const violations: Violation[] = [];
  const whitelistedImports = new Set<string>();

  function getLineNumber(pos: number): number {
    return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
  }

  function collectWhitelistedImports(node: ts.Node): void {
    if (!generatedClientModule) return;

    if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (mod === generatedClientModule || mod.startsWith(generatedClientModule + '/')) {
        if (node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
          for (const spec of node.importClause.namedBindings.elements) {
            whitelistedImports.add(spec.name.text);
          }
        }
        if (node.importClause?.name) {
          whitelistedImports.add(node.importClause.name.text);
        }
      }
    }
  }

  function isWhitelisted(name: string): boolean {
    return whitelistedImports.has(name);
  }

  function checkNode(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;

      if (ts.isIdentifier(expr)) {
        const name = expr.text;
        if (NETWORK_GLOBALS.has(name) && !isWhitelisted(name)) {
          violations.push({
            file: filePath,
            line: getLineNumber(expr.pos),
            description: `Direct call to global "${name}"`,
          });
        }
      }

      if (ts.isPropertyAccessExpression(expr)) {
        const obj = expr.expression;
        const prop = expr.name.text;

        if (ts.isIdentifier(obj)) {
          const objName = obj.text;
          if ((objName === 'window' || objName === 'globalThis' || objName === 'self') && NETWORK_GLOBALS.has(prop)) {
            violations.push({
              file: filePath,
              line: getLineNumber(expr.pos),
              description: `Call to ${objName}.${prop}`,
            });
          }
        }
      }

      if (ts.isElementAccessExpression(expr)) {
        const obj = expr.expression;
        if (ts.isIdentifier(obj) && (obj.text === 'window' || obj.text === 'globalThis' || obj.text === 'self')) {
          if (expr.argumentExpression && ts.isStringLiteral(expr.argumentExpression)) {
            const prop = expr.argumentExpression.text;
            if (NETWORK_GLOBALS.has(prop)) {
              violations.push({
                file: filePath,
                line: getLineNumber(expr.pos),
                description: `Dynamic call to ${obj.text}["${prop}"]`,
              });
            }
          } else {
            violations.push({
              file: filePath,
              line: getLineNumber(expr.pos),
              description: `Ambiguous dynamic property access on ${obj.text} — cannot determine if network call`,
            });
          }
        }
      }

    }

    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (NETWORK_GLOBALS.has(name) && !isWhitelisted(name)) {
        violations.push({
          file: filePath,
          line: getLineNumber(node.pos),
          description: `Instantiation of "${name}"`,
        });
      }
    }

    if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (NETWORK_MODULES.has(mod)) {
        if (!generatedClientModule || mod !== generatedClientModule) {
          violations.push({
            file: filePath,
            line: getLineNumber(node.pos),
            description: `Import from forbidden network module "${mod}"`,
          });
        }
      }
    }

    ts.forEachChild(node, checkNode);
  }

  ts.forEachChild(sourceFile, collectWhitelistedImports);
  ts.forEachChild(sourceFile, checkNode);

  return violations;
}

export async function checkForbiddenPatterns(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();
  const allViolations: string[] = [];

  for (const [surfaceName, surface] of Object.entries(ctx.config.surfaces)) {
    if (surface.type !== 'frontend') continue;
    if (!surface.source_glob) continue;

    const surfaceRoot = join(ctx.projectRoot, surface.root);
    const files = await fg(surface.source_glob, { cwd: surfaceRoot, absolute: true });

    for (const file of files) {
      const content = await readFile(file, 'utf-8');
      const relFile = file.replace(surfaceRoot + '/', '');

      const violations = analyzeFileAST(content, relFile, surface.generated_client_module);

      for (const v of violations) {
        const isExcepted = (ctx.config.exceptions ?? []).some(
          exc =>
            exc.check === 'forbidden-patterns' &&
            exc.surface === surfaceName &&
            exc.file === relFile &&
            new Date(exc.expiry) > new Date(),
        );

        if (!isExcepted) {
          allViolations.push(`${surfaceName}:${v.file}:${v.line} — ${v.description}`);
        }
      }
    }
  }

  if (allViolations.length > 0) {
    return {
      check: 'forbidden-patterns',
      status: 'RED',
      evidence: allViolations.join('\n'),
      reason: `${allViolations.length} forbidden pattern violation(s) found (AST-verified)`,
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'forbidden-patterns',
    status: 'GREEN',
    evidence: 'No forbidden network calls detected in any frontend surface (AST-verified)',
    durationMs: performance.now() - start,
  };
}
