import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkDependencyMatrix } from '../../src/checks/dependency-matrix.js';
import type { CheckContext, WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-dep-matrix');

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: {
        frontend: { type: 'frontend', root: './frontend' },
        backend: { type: 'backend', root: './backend' },
      },
      artifacts: { dir: './artifacts' },
      checks: { local: [], ci: [], postdeploy: [] },
      provider_matrix: [
        { provider: 'stripe', frontend_package: '@stripe/stripe-js', backend_package: 'stripe', required_version: '14.x' },
      ],
      ...overrides,
    },
    projectRoot: TMP,
    contractHash: null,
    phase: 'ci',
    adapter: {} as CheckContext['adapter'],
  };
}

beforeEach(async () => {
  await mkdir(TMP, { recursive: true });
});

afterEach(async () => {
  await rm(TMP, { recursive: true, force: true });
});

describe('dependency-matrix', () => {
  it('GREEN when no provider_matrix configured', async () => {
    const ctx = makeCtx({ provider_matrix: undefined });
    const result = await checkDependencyMatrix(ctx);
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('skipped');
  });

  it('GREEN when provider_matrix empty', async () => {
    const ctx = makeCtx({ provider_matrix: [] });
    const result = await checkDependencyMatrix(ctx);
    expect(result.status).toBe('GREEN');
  });

  it('RED when frontend package not found', async () => {
    const dir = join(TMP, 'no-fe');
    await mkdir(join(dir, 'frontend'), { recursive: true });
    await mkdir(join(dir, 'backend'), { recursive: true });

    await writeFile(
      join(dir, 'frontend', 'package.json'),
      JSON.stringify({ name: 'fe', dependencies: {} }),
    );
    await writeFile(
      join(dir, 'backend', 'package.json'),
      JSON.stringify({ name: 'be', dependencies: { stripe: '14.5.0' } }),
    );

    const ctx = makeCtx();
    ctx.projectRoot = dir;

    const result = await checkDependencyMatrix(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('frontend package "@stripe/stripe-js" not found');
  });

  it('GREEN when both FE and BE satisfy required_version', async () => {
    const dir = join(TMP, 'match');
    await mkdir(join(dir, 'frontend'), { recursive: true });
    await mkdir(join(dir, 'backend'), { recursive: true });

    await writeFile(
      join(dir, 'frontend', 'package.json'),
      JSON.stringify({ name: 'fe', dependencies: { '@stripe/stripe-js': '14.5.0' } }),
    );
    await writeFile(
      join(dir, 'backend', 'package.json'),
      JSON.stringify({ name: 'be', dependencies: { stripe: '14.6.0' } }),
    );

    const ctx = makeCtx();
    ctx.projectRoot = dir;

    const result = await checkDependencyMatrix(ctx);
    expect(result.status).toBe('GREEN');
  });

  it('RED when frontend version does not satisfy', async () => {
    const dir = join(TMP, 'fe-mismatch');
    await mkdir(join(dir, 'frontend'), { recursive: true });
    await mkdir(join(dir, 'backend'), { recursive: true });

    await writeFile(
      join(dir, 'frontend', 'package.json'),
      JSON.stringify({ name: 'fe', dependencies: { '@stripe/stripe-js': '13.0.0' } }),
    );
    await writeFile(
      join(dir, 'backend', 'package.json'),
      JSON.stringify({ name: 'be', dependencies: { stripe: '14.5.0' } }),
    );

    const ctx = makeCtx();
    ctx.projectRoot = dir;

    const result = await checkDependencyMatrix(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('does not satisfy required');
  });

  it('RED when backend_env not set', async () => {
    const dir = join(TMP, 'env');
    await mkdir(join(dir, 'frontend'), { recursive: true });

    await writeFile(
      join(dir, 'frontend', 'package.json'),
      JSON.stringify({ name: 'fe', dependencies: { '@stripe/stripe-js': '14.5.0' } }),
    );

    const ctx = makeCtx({
      provider_matrix: [
        { provider: 'stripe', frontend_package: '@stripe/stripe-js', backend_env: 'STRIPE_VERSION', required_version: '14.x' },
      ],
      surfaces: {
        frontend: { type: 'frontend', root: './frontend' },
      },
    });
    ctx.projectRoot = dir;

    const result = await checkDependencyMatrix(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('$STRIPE_VERSION not set');
  });
});
