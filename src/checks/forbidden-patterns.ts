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

const GLOBAL_NETWORK_HOSTS = new Set(['window', 'globalThis', 'self']);
const INDIRECT_CALL_METHODS = new Set(['bind', 'call', 'apply']);

interface Violation {
  file: string;
  line: number;
  description: string;
}

interface CompiledPolicyPattern {
  raw: string;
  re: RegExp;
}

function analyzeFileAST(
  content: string,
  filePath: string,
  generatedClientModule: string | undefined,
): Violation[] {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
  const violations: Violation[] = [];
  const whitelistedImports = new Set<string>();
  const forbiddenAliases = new Set<string>();

  function getLineNumber(pos: number): number {
    return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
  }

  function addViolation(pos: number, description: string): void {
    violations.push({
      file: filePath,
      line: getLineNumber(pos),
      description,
    });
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

  function isGlobalNetworkHost(expr: ts.Expression): expr is ts.Identifier {
    return ts.isIdentifier(expr) && GLOBAL_NETWORK_HOSTS.has(expr.text);
  }

  function resolveForbiddenCallable(expr: ts.Expression): string | null {
    if (ts.isIdentifier(expr)) {
      if (forbiddenAliases.has(expr.text)) return expr.text;
      if (NETWORK_GLOBALS.has(expr.text) && !isWhitelisted(expr.text)) return expr.text;
      return null;
    }

    if (ts.isPropertyAccessExpression(expr)) {
      if (isGlobalNetworkHost(expr.expression) && NETWORK_GLOBALS.has(expr.name.text)) {
        return `${expr.expression.text}.${expr.name.text}`;
      }
      if (INDIRECT_CALL_METHODS.has(expr.name.text)) {
        return resolveForbiddenCallable(expr.expression);
      }
      return null;
    }

    if (
      ts.isElementAccessExpression(expr)
      && isGlobalNetworkHost(expr.expression)
      && expr.argumentExpression
      && ts.isStringLiteral(expr.argumentExpression)
      && NETWORK_GLOBALS.has(expr.argumentExpression.text)
    ) {
      return `${expr.expression.text}["${expr.argumentExpression.text}"]`;
    }

    if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)) {
      const method = expr.expression.name.text;
      if (INDIRECT_CALL_METHODS.has(method)) {
        const base = resolveForbiddenCallable(expr.expression.expression);
        if (base) {
          return `${base}.${method}()`;
        }
      }
    }

    return null;
  }

  function registerForbiddenAlias(aliasName: string, target: string, pos: number): void {
    forbiddenAliases.add(aliasName);
    addViolation(pos, `Aliasing forbidden network callable "${target}" as "${aliasName}"`);
  }

  function checkAliasAssignment(targetNode: ts.Expression, aliasName: string, pos: number): void {
    if (isWhitelisted(aliasName)) return;
    const target = resolveForbiddenCallable(targetNode);
    if (!target) return;
    registerForbiddenAlias(aliasName, target, pos);
  }

  function checkNode(node: ts.Node): void {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      checkAliasAssignment(node.initializer, node.name.text, node.name.pos);
    }

    if (
      ts.isBinaryExpression(node)
      && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isIdentifier(node.left)
    ) {
      checkAliasAssignment(node.right, node.left.text, node.left.pos);
    }

    if (ts.isCallExpression(node)) {
      const expr = node.expression;

      if (ts.isIdentifier(expr)) {
        const name = expr.text;
        if (NETWORK_GLOBALS.has(name) && !isWhitelisted(name)) {
          addViolation(expr.pos, `Direct call to global "${name}"`);
        } else if (forbiddenAliases.has(name)) {
          addViolation(expr.pos, `Call through forbidden alias "${name}"`);
        }
      }

      if (ts.isPropertyAccessExpression(expr)) {
        const obj = expr.expression;
        const prop = expr.name.text;

        if (ts.isIdentifier(obj)) {
          const objName = obj.text;
          if (GLOBAL_NETWORK_HOSTS.has(objName) && NETWORK_GLOBALS.has(prop)) {
            addViolation(expr.pos, `Call to ${objName}.${prop}`);
          }
        }

        if (INDIRECT_CALL_METHODS.has(prop)) {
          const target = resolveForbiddenCallable(obj);
          if (target) {
            addViolation(expr.pos, `Indirect ${prop}() on forbidden network callable "${target}"`);
          }
        }
      }

      if (ts.isElementAccessExpression(expr)) {
        const obj = expr.expression;
        if (isGlobalNetworkHost(obj)) {
          if (expr.argumentExpression && ts.isStringLiteral(expr.argumentExpression)) {
            const prop = expr.argumentExpression.text;
            if (NETWORK_GLOBALS.has(prop)) {
              addViolation(expr.pos, `Dynamic call to ${obj.text}["${prop}"]`);
            }
          } else {
            addViolation(
              expr.pos,
              `Ambiguous dynamic property access on ${obj.text} — cannot determine if network call`,
            );
          }
        }
      }

    }

    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (NETWORK_GLOBALS.has(name) && !isWhitelisted(name)) {
        addViolation(node.pos, `Instantiation of "${name}"`);
      }
    }

    if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      if (NETWORK_MODULES.has(mod)) {
        if (!generatedClientModule || mod !== generatedClientModule) {
          addViolation(node.pos, `Import from forbidden network module "${mod}"`);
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
  const allViolations = new Set<string>();
  const invalidPatterns: string[] = [];

  function matchesException(
    surfaceName: string,
    file: string,
    description: string,
    policyPattern?: string,
  ): boolean {
    return (ctx.config.exceptions ?? []).some(exc => {
      if (exc.check !== 'forbidden-patterns' || exc.surface !== surfaceName || exc.file !== file) {
        return false;
      }
      if (new Date(exc.expiry) <= new Date()) return false;

      if (policyPattern) {
        // Regex-policy exceptions must explicitly name the matching forbidden pattern.
        return exc.pattern === policyPattern;
      }

      if (!exc.pattern) return true;
      try {
        return new RegExp(exc.pattern).test(description);
      } catch {
        return false;
      }
    });
  }

  function compilePolicyPatterns(surfaceName: string, patterns: string[] | undefined): CompiledPolicyPattern[] {
    const compiled: CompiledPolicyPattern[] = [];
    for (const raw of patterns ?? []) {
      try {
        compiled.push({ raw, re: new RegExp(raw, 'gm') });
      } catch (err) {
        invalidPatterns.push(`surface=${surfaceName}, pattern="${raw}", error=${String(err)}`);
      }
    }
    return compiled;
  }

  function lineNumberAt(source: string, offset: number): number {
    let line = 1;
    for (let i = 0; i < offset; i += 1) {
      if (source.charCodeAt(i) === 10) line += 1;
    }
    return line;
  }

  for (const [surfaceName, surface] of Object.entries(ctx.config.surfaces)) {
    if (surface.type !== 'frontend') continue;
    if (!surface.source_glob) continue;

    const surfaceRoot = join(ctx.projectRoot, surface.root);
    const policyPatterns = compilePolicyPatterns(surfaceName, surface.forbidden_patterns);
    const files = await fg(surface.source_glob, { cwd: surfaceRoot, absolute: true });

    for (const file of files) {
      const content = await readFile(file, 'utf-8');
      const relFile = file.replace(surfaceRoot + '/', '');

      const violations = analyzeFileAST(content, relFile, surface.generated_client_module);

      for (const v of violations) {
        if (!matchesException(surfaceName, relFile, v.description)) {
          allViolations.add(`${surfaceName}:${v.file}:${v.line} — ${v.description}`);
        }
      }

      for (const policy of policyPatterns) {
        policy.re.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = policy.re.exec(content)) !== null) {
          const line = lineNumberAt(content, match.index);
          const description = `Configured forbidden pattern matched: "${policy.raw}"`;
          if (!matchesException(surfaceName, relFile, description, policy.raw)) {
            allViolations.add(`${surfaceName}:${relFile}:${line} — ${description}`);
          }

          if (match[0].length === 0) {
            policy.re.lastIndex += 1;
          }
        }
      }
    }
  }

  if (invalidPatterns.length > 0) {
    return {
      check: 'forbidden-patterns',
      status: 'RED',
      evidence: `Invalid forbidden_patterns regex:\n${invalidPatterns.sort().join('\n')}`,
      reason: 'Fix invalid regex in workbook.yaml surfaces.*.forbidden_patterns',
      durationMs: performance.now() - start,
    };
  }

  if (allViolations.size > 0) {
    return {
      check: 'forbidden-patterns',
      status: 'RED',
      evidence: [...allViolations].sort().join('\n'),
      reason: `${allViolations.size} forbidden pattern violation(s) found (AST + configured regex policy)`,
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'forbidden-patterns',
    status: 'GREEN',
    evidence: 'No forbidden network calls or configured forbidden patterns detected in frontend surfaces',
    durationMs: performance.now() - start,
  };
}
