import { readFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { buildSchema, parse as parseGql } from 'graphql';
import { BaseAdapter } from './base.js';
import type { ContractFormat, ContractOperation } from '../types/index.js';

export class GraphQLAdapter extends BaseAdapter {
  format: ContractFormat = 'graphql';

  async validate(contractPath: string): Promise<{ valid: boolean; errors: string[] }> {
    try {
      const source = await readFile(contractPath, 'utf-8');
      buildSchema(source);
      return { valid: true, errors: [] };
    } catch (err) {
      return { valid: false, errors: [String(err)] };
    }
  }

  async extractOperations(contractPath: string): Promise<ContractOperation[]> {
    const source = await readFile(contractPath, 'utf-8');
    const doc = parseGql(source);
    const operations: ContractOperation[] = [];

    for (const def of doc.definitions) {
      if (def.kind === 'ObjectTypeDefinition' || def.kind === 'ObjectTypeExtension') {
        const typeName = def.name.value;
        if (['Query', 'Mutation', 'Subscription'].includes(typeName)) {
          const method = typeName === 'Mutation' ? 'POST' : 'GET';
          for (const field of def.fields ?? []) {
            operations.push({
              id: `${typeName}.${field.name.value}`,
              method,
              path: `/${typeName.toLowerCase()}/${field.name.value}`,
              summary: undefined,
            });
          }
        }
      }
    }

    return operations;
  }

  async resolveReferences(contractPath: string): Promise<string[]> {
    try {
      const source = await readFile(contractPath, 'utf-8');
      const dir = dirname(contractPath);
      const importPattern = /^#\s*import\s+.*?from\s+['"](.+?)['"]/gm;
      const refs: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = importPattern.exec(source)) !== null) {
        refs.push(resolve(join(dir, match[1])));
      }
      return refs;
    } catch {
      return [];
    }
  }
}
