import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkForbiddenPatterns } from '../../src/checks/forbidden-patterns.js';
import type { CheckContext, WorkbookConfig, ContractAdapter } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-ast-fp');

const dummyAdapter: ContractAdapter = {
  format: 'openapi',
  validate: async () => ({ valid: true, errors: [] }),
  extractOperations: async () => [],
  extractErrorSchema: async () => null,
  resolveReferences: async () => [],
};

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: {
        frontend: {
          type: 'frontend',
          root: '.',
          source_glob: '**/*.ts',
          forbidden_patterns: ['fetch\\('],
          ...overrides?.surfaces?.frontend,
        },
      },
      artifacts: { dir: './artifacts' },
      checks: { local: [], ci: [], postdeploy: [] },
      ...overrides,
    },
    projectRoot: TMP,
    contractHash: null,
    phase: 'local',
    adapter: dummyAdapter,
  };
}

beforeAll(async () => {
  await mkdir(TMP, { recursive: true });
});

afterAll(async () => {
  await rm(TMP, { recursive: true, force: true });
});

describe('forbidden-patterns AST', () => {
  it('detects direct fetch() call', async () => {
    const dir = join(TMP, 'test-direct');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'file.ts'), 'const data = fetch("/api/users");');
    const ctx = makeCtx({ surfaces: { frontend: { type: 'frontend', root: '.', source_glob: '**/*.ts', forbidden_patterns: ['fetch\\('] } } });
    ctx.projectRoot = dir;
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Direct call to global "fetch"');
  });

  it('detects window.fetch()', async () => {
    const dir = join(TMP, 'test-window');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'file.ts'), 'window.fetch("/api/users");');
    const ctx = makeCtx({ surfaces: { frontend: { type: 'frontend', root: '.', source_glob: '**/*.ts', forbidden_patterns: ['fetch\\('] } } });
    ctx.projectRoot = dir;
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('window.fetch');
  });

  it('detects globalThis.fetch()', async () => {
    const dir = join(TMP, 'test-global');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'file.ts'), 'globalThis.fetch("/api");');
    const ctx = makeCtx({ surfaces: { frontend: { type: 'frontend', root: '.', source_glob: '**/*.ts', forbidden_patterns: ['fetch\\('] } } });
    ctx.projectRoot = dir;
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('globalThis.fetch');
  });

  it('detects window["fetch"]() dynamic access', async () => {
    const dir = join(TMP, 'test-dynamic');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'file.ts'), 'window["fetch"]("/api");');
    const ctx = makeCtx({ surfaces: { frontend: { type: 'frontend', root: '.', source_glob: '**/*.ts', forbidden_patterns: ['fetch\\('] } } });
    ctx.projectRoot = dir;
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Dynamic call');
  });

  it('detects ambiguous dynamic property access', async () => {
    const dir = join(TMP, 'test-ambiguous');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'file.ts'), 'const fn = "fetch"; window[fn]("/api");');
    const ctx = makeCtx({ surfaces: { frontend: { type: 'frontend', root: '.', source_glob: '**/*.ts', forbidden_patterns: ['fetch\\('] } } });
    ctx.projectRoot = dir;
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Ambiguous');
  });

  it('detects import from forbidden network module', async () => {
    const dir = join(TMP, 'test-axios');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'file.ts'), 'import axios from "axios";\naxios.get("/api");');
    const ctx = makeCtx({ surfaces: { frontend: { type: 'frontend', root: '.', source_glob: '**/*.ts', forbidden_patterns: ['axios'] } } });
    ctx.projectRoot = dir;
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('forbidden network module "axios"');
  });

  it('whitelists calls from generated_client_module', async () => {
    await writeFile(join(TMP, 'whitelisted.ts'), 'import { fetch } from "@generated/client";\nfetch("/api");');
    const ctx = makeCtx({
      surfaces: {
        frontend: {
          type: 'frontend',
          root: '.',
          source_glob: 'whitelisted.ts',
          forbidden_patterns: ['fetch\\('],
          generated_client_module: '@generated/client',
        },
      },
    });
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('GREEN');
  });

  it('GREEN when no violations exist', async () => {
    await writeFile(join(TMP, 'clean.ts'), 'const x = 1 + 2;\nconsole.log(x);');
    const ctx = makeCtx({
      surfaces: {
        frontend: {
          type: 'frontend',
          root: '.',
          source_glob: 'clean.ts',
          forbidden_patterns: ['fetch\\('],
        },
      },
    });
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('GREEN');
  });

  it('respects exceptions with valid expiry', async () => {
    await writeFile(join(TMP, 'excepted.ts'), 'fetch("/legacy");');
    const futureDate = new Date(Date.now() + 86400000 * 30).toISOString().slice(0, 10);
    const ctx = makeCtx({
      surfaces: {
        frontend: {
          type: 'frontend',
          root: '.',
          source_glob: 'excepted.ts',
          forbidden_patterns: ['fetch\\('],
        },
      },
      exceptions: [{
        check: 'forbidden-patterns',
        surface: 'frontend',
        file: 'excepted.ts',
        reason: 'Legacy code',
        owner: 'team-x',
        expiry: futureDate,
      }],
    });
    const result = await checkForbiddenPatterns(ctx);
    expect(result.status).toBe('GREEN');
  });
});
