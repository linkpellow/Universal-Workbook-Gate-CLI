import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { loadConfig } from '../../src/config/loader.js';
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

const TMP = join(import.meta.dirname, '..', '.tmp-config');

beforeAll(async () => {
  await mkdir(TMP, { recursive: true });
});

afterAll(async () => {
  await rm(TMP, { recursive: true, force: true });
});

describe('config loader', () => {
  it('throws if no workbook.yaml found', async () => {
    const dir = join(TMP, 'empty');
    await mkdir(dir, { recursive: true });
    await expect(loadConfig(dir)).rejects.toThrow('No workbook.yaml found');
  });

  it('loads valid workbook.yaml with existing paths', async () => {
    const dir = join(TMP, 'valid');
    await mkdir(join(dir, 'backend'), { recursive: true });
    await mkdir(join(dir, 'artifacts'), { recursive: true });
    await writeFile(join(dir, 'api.json'), '{}');
    await writeFile(join(dir, 'workbook.yaml'), `
contract:
  format: openapi
  path: api.json
surfaces:
  backend:
    type: backend
    root: ./backend
artifacts:
  dir: ./artifacts
checks:
  local:
    - contract-valid
  ci:
    - contract-valid
  postdeploy: []
`);
    const config = await loadConfig(dir);
    expect(config.contract.format).toBe('openapi');
    expect(config.contract.path).toBe('api.json');
    expect(config.surfaces.backend.type).toBe('backend');
    expect(config.checks.local).toEqual(['contract-valid']);
  });

  it('rejects config with no surfaces', async () => {
    const dir = join(TMP, 'no-surfaces');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'workbook.yaml'), `
contract:
  format: openapi
  path: api.json
surfaces: {}
artifacts:
  dir: ./artifacts
checks:
  local: []
  ci: []
  postdeploy: []
`);
    await expect(loadConfig(dir)).rejects.toThrow('At least one surface');
  });

  it('rejects invalid YAML', async () => {
    const dir = join(TMP, 'bad-yaml');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'workbook.yaml'), ':::bad');
    await expect(loadConfig(dir)).rejects.toThrow();
  });
});

describe('config filesystem validation', () => {
  it('throws when contract file does not exist', async () => {
    const dir = join(TMP, 'missing-contract');
    await mkdir(join(dir, 'backend'), { recursive: true });
    await writeFile(join(dir, 'workbook.yaml'), `
contract:
  format: openapi
  path: nonexistent.json
surfaces:
  backend:
    type: backend
    root: ./backend
artifacts:
  dir: ./artifacts
checks:
  local: []
  ci: []
  postdeploy: []
`);
    await expect(loadConfig(dir)).rejects.toThrow('Contract file not found');
  });

  it('throws when surface root directory does not exist', async () => {
    const dir = join(TMP, 'missing-surface-root');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'api.json'), '{}');
    await writeFile(join(dir, 'workbook.yaml'), `
contract:
  format: openapi
  path: api.json
surfaces:
  backend:
    type: backend
    root: ./nonexistent-dir
artifacts:
  dir: ./artifacts
checks:
  local: []
  ci: []
  postdeploy: []
`);
    await expect(loadConfig(dir)).rejects.toThrow('root directory not found');
  });

  it('throws when exception file does not exist', async () => {
    const dir = join(TMP, 'missing-exc-file');
    await mkdir(join(dir, 'frontend'), { recursive: true });
    await writeFile(join(dir, 'api.json'), '{}');
    await writeFile(join(dir, 'workbook.yaml'), `
contract:
  format: openapi
  path: api.json
surfaces:
  frontend:
    type: frontend
    root: ./frontend
artifacts:
  dir: ./artifacts
checks:
  local: []
  ci: []
  postdeploy: []
exceptions:
  - check: forbidden-patterns
    surface: frontend
    file: does-not-exist.ts
    reason: Legacy code
    owner: team-x
    expiry: "2099-01-01"
`);
    await expect(loadConfig(dir)).rejects.toThrow('Exception file not found');
  });

  it('throws when meta_endpoint does not start with /', async () => {
    const dir = join(TMP, 'bad-endpoint');
    await mkdir(join(dir, 'backend'), { recursive: true });
    await writeFile(join(dir, 'api.json'), '{}');
    await writeFile(join(dir, 'workbook.yaml'), `
contract:
  format: openapi
  path: api.json
surfaces:
  backend:
    type: backend
    root: ./backend
    meta_endpoint: meta/contract
artifacts:
  dir: ./artifacts
checks:
  local: []
  ci: []
  postdeploy: []
`);
    await expect(loadConfig(dir)).rejects.toThrow('meta_endpoint must start with "/"');
  });
});
