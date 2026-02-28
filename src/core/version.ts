import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

let cachedVersion: string | undefined;

export function getCliVersion(): string {
  if (cachedVersion !== undefined) return cachedVersion;

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);

  const paths = [
    join(__dirname, '..', '..', 'package.json'),
    join(__dirname, '..', 'package.json'),
  ];

  for (const p of paths) {
    try {
      const pkg = JSON.parse(readFileSync(p, 'utf-8'));
      if (pkg.name === 'workbook-gate' && pkg.version) {
        cachedVersion = pkg.version as string;
        return cachedVersion;
      }
    } catch {
      continue;
    }
  }

  cachedVersion = 'unknown';
  return cachedVersion;
}
