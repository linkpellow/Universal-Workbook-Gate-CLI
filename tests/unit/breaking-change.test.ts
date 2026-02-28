import { describe, it, expect, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkBreakingChange } from '../../src/checks/breaking-change.js';
import { getAdapter } from '../../src/adapters/registry.js';
import type { CheckContext, WorkbookConfig } from '../../src/types/index.js';

const TMP = join(import.meta.dirname, '..', '.tmp-breaking-change');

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

describe('breaking-change', () => {
  afterEach(async () => {
    await rm(TMP, { recursive: true, force: true });
  });

  it('GREEN with guidance when baseline file is missing', async () => {
    await mkdir(TMP, { recursive: true });
    const result = await checkBreakingChange(makeCtx());
    expect(result.status).toBe('GREEN');
    expect(result.evidence).toContain('workbook baseline update');
  });

  it('RED when baseline hash format is invalid', async () => {
    await mkdir(TMP, { recursive: true });
    await writeFile(join(TMP, '.workbook-previous-hash'), 'not-a-sha');
    const result = await checkBreakingChange(makeCtx());
    expect(result.status).toBe('RED');
    expect(result.evidence).toContain('Invalid baseline hash');
  });
});
