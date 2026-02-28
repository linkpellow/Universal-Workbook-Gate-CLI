import { describe, it, expect, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkSmokeReport } from '../../src/checks/smoke-report.js';
import { getAdapter } from '../../src/adapters/registry.js';
import type { CheckContext, WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-smoke-report');

function makeCtx(overrides?: Partial<WorkbookConfig>): CheckContext {
  return {
    config: {
      contract: { format: 'openapi', path: 'api.json' },
      surfaces: { backend: { type: 'backend', root: './backend' } },
      artifacts: { dir: './artifacts' },
      checks: { local: [], ci: [], postdeploy: [] },
      ...overrides,
    },
    projectRoot: TMP,
    contractHash: 'contract-hash',
    contractHashError: null,
    phase: 'ci',
    adapter: getAdapter('openapi'),
  };
}

async function writeSmokeReport(paths: Array<Record<string, unknown>>): Promise<void> {
  await mkdir(join(TMP, 'artifacts', 'smoke'), { recursive: true });
  await writeFile(
    join(TMP, 'artifacts', 'smoke', 'smoke-report.json'),
    JSON.stringify({
      contract_hash: 'contract-hash',
      critical_paths: paths,
      generated_at: new Date().toISOString(),
    }),
  );
}

describe('smoke-report', () => {
  afterEach(async () => {
    await rm(TMP, { recursive: true, force: true });
  });

  it('RED when configured critical path is missing in report', async () => {
    await writeSmokeReport([
      {
        name: 'Health check',
        status: 'pass',
        steps: [{ operation: 'GET /health', status: 'pass', response_code: 200 }],
      },
    ]);
    const ctx = makeCtx({
      critical_paths: [
        { name: 'Login flow', steps: ['POST /auth/login', 'GET /me'] },
      ],
    });
    const result = await checkSmokeReport(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Missing critical path in report');
  });

  it('RED when configured critical path steps are not present in expected order', async () => {
    await writeSmokeReport([
      {
        name: 'Login flow',
        status: 'pass',
        steps: [
          { operation: 'GET /me', status: 'pass', response_code: 200 },
          { operation: 'POST /auth/login', status: 'pass', response_code: 200 },
        ],
      },
    ]);
    const ctx = makeCtx({
      critical_paths: [
        { name: 'Login flow', steps: ['POST /auth/login', 'GET /me'] },
      ],
    });
    const result = await checkSmokeReport(ctx);
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('missing expected step in order');
  });

  it('GREEN when configured critical paths and step order are covered', async () => {
    await writeSmokeReport([
      {
        name: 'Login flow',
        status: 'pass',
        steps: [
          { operation: 'POST /auth/login', status: 'pass', response_code: 200 },
          { operation: 'GET /me', status: 'pass', response_code: 200 },
          { operation: 'GET /settings', status: 'pass', response_code: 200 },
        ],
      },
    ]);
    const ctx = makeCtx({
      critical_paths: [
        { name: 'Login flow', steps: ['POST /auth/login', 'GET /me'] },
      ],
    });
    const result = await checkSmokeReport(ctx);
    expect(result.status).toBe('GREEN');
  });
});
