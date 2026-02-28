import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import type { ContractFormat } from '../types/index.js';

export function computeHash(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export async function computeFileHash(filePath: string): Promise<string> {
  const content = await readFile(filePath);
  return computeHash(content);
}

function deepSortKeys(obj: unknown): unknown {
  if (Array.isArray(obj)) {
    return obj.map(deepSortKeys);
  }
  if (obj !== null && typeof obj === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj as Record<string, unknown>).sort()) {
      sorted[key] = deepSortKeys((obj as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return obj;
}

function normalizeGraphQL(source: string): string {
  return source
    .replace(/#[^\n]*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeCanonicalHash(content: string, format: ContractFormat): string {
  switch (format) {
    case 'openapi': {
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        parsed = parseYaml(content);
      }
      const sorted = deepSortKeys(parsed);
      return computeHash(JSON.stringify(sorted));
    }
    case 'graphql': {
      return computeHash(normalizeGraphQL(content));
    }
    case 'protobuf':
    case 'trpc': {
      return computeHash(content);
    }
  }
}

export async function computeDeepContractHash(
  mainContractPath: string,
  format: ContractFormat,
  referencedPaths: string[],
): Promise<string> {
  const mainContent = await readFile(mainContractPath, 'utf-8');
  const mainHash = computeCanonicalHash(mainContent, format);

  if (referencedPaths.length === 0) {
    return mainHash;
  }

  const refHashes: string[] = [];
  for (const refPath of [...referencedPaths].sort()) {
    const refContent = await readFile(refPath, 'utf-8');
    refHashes.push(computeCanonicalHash(refContent, format));
  }

  return computeHash(mainHash + refHashes.join(''));
}

export async function computeResolvedContractHash(
  contractPath: string,
  format: ContractFormat,
  resolveReferences: (contractPath: string) => Promise<string[]>,
): Promise<{ hash: string; references: string[] }> {
  const references = await resolveReferences(contractPath);
  const hash = await computeDeepContractHash(contractPath, format, references);
  return { hash, references };
}
