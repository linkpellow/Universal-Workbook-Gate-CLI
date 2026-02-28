import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { WorkbookConfigSchema } from './schema.js';
import type { WorkbookConfig } from '../types/index.js';
import { fileExists } from '../core/evidence.js';

const CONFIG_FILENAMES = ['workbook.yaml', 'workbook.yml'];

export async function findConfigPath(projectRoot: string): Promise<string | null> {
  for (const name of CONFIG_FILENAMES) {
    const p = join(projectRoot, name);
    if (await fileExists(p)) return p;
  }
  return null;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    const s = await stat(path);
    return s.isDirectory();
  } catch {
    return false;
  }
}

async function validateConfigFilesystem(
  config: WorkbookConfig,
  projectRoot: string,
): Promise<void> {
  const errors: string[] = [];

  const contractPath = join(projectRoot, config.contract.path);
  if (!(await fileExists(contractPath))) {
    errors.push(`Contract file not found: ${config.contract.path}`);
  }

  for (const [name, surface] of Object.entries(config.surfaces)) {
    const surfaceRoot = join(projectRoot, surface.root);
    if (!(await isDirectory(surfaceRoot))) {
      errors.push(`Surface "${name}" root directory not found: ${surface.root}`);
    }

    if (surface.meta_endpoint && !surface.meta_endpoint.startsWith('/')) {
      errors.push(`Surface "${name}" meta_endpoint must start with "/": ${surface.meta_endpoint}`);
    }
  }

  if (config.exceptions) {
    for (const exc of config.exceptions) {
      if (exc.file) {
        const surface = config.surfaces[exc.surface];
        if (surface) {
          const excFilePath = join(projectRoot, surface.root, exc.file);
          if (!(await fileExists(excFilePath))) {
            errors.push(`Exception file not found: ${exc.file} (surface: ${exc.surface})`);
          }
        } else {
          errors.push(`Exception references unknown surface: ${exc.surface}`);
        }
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(
      `Workbook config references missing paths (RED — gate cannot start):\n${errors.map(e => `  - ${e}`).join('\n')}`,
    );
  }
}

export async function loadConfig(projectRoot: string): Promise<WorkbookConfig> {
  const configPath = await findConfigPath(projectRoot);
  if (!configPath) {
    throw new Error(
      `No workbook.yaml found in ${projectRoot}. Run "workbook init" to create one.`,
    );
  }

  const raw = await readFile(configPath, 'utf-8');
  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (err) {
    throw new Error(`Invalid YAML in ${configPath}: ${String(err)}`);
  }

  const result = WorkbookConfigSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map(i => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid workbook.yaml:\n${issues}`);
  }

  const config = result.data as WorkbookConfig;
  await validateConfigFilesystem(config, projectRoot);
  return config;
}
