import { describe, it, expect, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkUndeclaredRoutes } from '../../src/checks/undeclared-routes.js';
import { getAdapter } from '../../src/adapters/registry.js';
import type { CheckContext, WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-undeclared-routes');

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: {
        backend: {
          type: 'backend',
          root: './backend',
          routes_glob: 'src/**/*.ts',
        },
      },
      artifacts: { dir: './artifacts' },
      checks: { local: [], ci: [], postdeploy: [] },
      ...overrides,
    },
    projectRoot: TMP,
    contractHash: null,
    contractHashError: null,
    phase: 'ci',
    adapter: getAdapter('openapi'),
  };
}

describe('undeclared-routes', () => {
  afterEach(async () => {
    await rm(TMP, { recursive: true, force: true });
  });

  it('RED when method/path route exists in code but not contract', async () => {
    await mkdir(join(TMP, 'backend', 'src'), { recursive: true });
    await writeFile(
      join(TMP, 'api.json'),
      JSON.stringify({
        openapi: '3.0.0',
        info: { title: 'Test', version: '1.0.0' },
        paths: {
          '/users': {
            get: { operationId: 'listUsers', responses: { '200': { description: 'OK' } } },
          },
        },
      }),
    );
    await writeFile(join(TMP, 'backend', 'src', 'routes.ts'), 'router.delete("/users", handler);');

    const result = await checkUndeclaredRoutes(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('DELETE /users');
  });

  it('GREEN when method and normalized path exist in contract', async () => {
    await mkdir(join(TMP, 'backend', 'src'), { recursive: true });
    await writeFile(
      join(TMP, 'api.json'),
      JSON.stringify({
        openapi: '3.0.0',
        info: { title: 'Test', version: '1.0.0' },
        paths: {
          '/users/{id}': {
            get: { operationId: 'getUser', responses: { '200': { description: 'OK' } } },
          },
        },
      }),
    );
    await writeFile(join(TMP, 'backend', 'src', 'routes.ts'), 'router.get("/users/:id", handler);');

    const result = await checkUndeclaredRoutes(makeCtx());
    expect(result.status).toBe('GREEN');
  });
});
