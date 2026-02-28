import { describe, it, expect, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readArtifact } from '../../src/core/evidence.js';
import type { WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-evidence-conformance');

const config: WorkbookConfig = {
  contract: { format: 'openapi', path: 'api.json' },
  surfaces: { backend: { type: 'backend', root: './backend' } },
  artifacts: { dir: './artifacts' },
  checks: { local: [], ci: [], postdeploy: [] },
};

async function writeConformanceReport(payload: Record<string, unknown>): Promise<void> {
  await mkdir(join(TMP, 'artifacts', 'backend'), { recursive: true });
  await writeFile(
    join(TMP, 'artifacts', 'backend', 'conformance-report.json'),
    JSON.stringify(payload),
  );
}

describe('conformance-report schema invariants', () => {
  afterEach(async () => {
    await rm(TMP, { recursive: true, force: true });
  });

  it('rejects artifact when passed + failed does not equal total', async () => {
    await writeConformanceReport({
      contract_hash: 'abc123',
      total: 2,
      passed: 1,
      failed: 0,
      results: [
        { operation: 'getA', method: 'GET', path: '/a', status: 'pass' },
      ],
      generated_at: new Date().toISOString(),
    });

    const result = await readArtifact(config, TMP, 'backend', 'conformance-report');
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error).toContain('passed + failed');
    }
  });

  it('rejects artifact when results length does not equal total', async () => {
    await writeConformanceReport({
      contract_hash: 'abc123',
      total: 2,
      passed: 2,
      failed: 0,
      results: [
        { operation: 'getA', method: 'GET', path: '/a', status: 'pass' },
      ],
      generated_at: new Date().toISOString(),
    });

    const result = await readArtifact(config, TMP, 'backend', 'conformance-report');
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error).toContain('results length');
    }
  });

  it('rejects artifact when pass/fail counters do not match results statuses', async () => {
    await writeConformanceReport({
      contract_hash: 'abc123',
      total: 2,
      passed: 2,
      failed: 0,
      results: [
        { operation: 'getA', method: 'GET', path: '/a', status: 'pass' },
        { operation: 'getB', method: 'GET', path: '/b', status: 'fail' },
      ],
      generated_at: new Date().toISOString(),
    });

    const result = await readArtifact(config, TMP, 'backend', 'conformance-report');
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error).toContain('pass results count');
      expect(result.error).toContain('fail results count');
    }
  });

  it('accepts artifact when all count invariants hold', async () => {
    await writeConformanceReport({
      contract_hash: 'abc123',
      total: 2,
      passed: 1,
      failed: 1,
      results: [
        { operation: 'getA', method: 'GET', path: '/a', status: 'pass' },
        { operation: 'getB', method: 'GET', path: '/b', status: 'fail' },
      ],
      generated_at: new Date().toISOString(),
    });

    const result = await readArtifact(config, TMP, 'backend', 'conformance-report');
    expect('data' in result).toBe(true);
  });
});
