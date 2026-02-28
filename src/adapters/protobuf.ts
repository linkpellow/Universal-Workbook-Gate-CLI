import { readFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import protobuf from 'protobufjs';
import { BaseAdapter } from './base.js';
import type { ContractFormat, ContractOperation } from '../types/index.js';

export class ProtobufAdapter extends BaseAdapter {
  format: ContractFormat = 'protobuf';

  async validate(contractPath: string): Promise<{ valid: boolean; errors: string[] }> {
    try {
      await protobuf.load(contractPath);
      return { valid: true, errors: [] };
    } catch (err) {
      return { valid: false, errors: [String(err)] };
    }
  }

  async extractOperations(contractPath: string): Promise<ContractOperation[]> {
    const source = await readFile(contractPath, 'utf-8');
    const operations: ContractOperation[] = [];

    const servicePattern = /service\s+(\w+)\s*\{([^}]*)\}/g;
    const rpcPattern = /rpc\s+(\w+)\s*\(\s*(\w+)\s*\)\s*returns\s*\(\s*(\w+)\s*\)/g;

    let serviceMatch: RegExpExecArray | null;
    while ((serviceMatch = servicePattern.exec(source)) !== null) {
      const serviceName = serviceMatch[1];
      const serviceBody = serviceMatch[2];

      let rpcMatch: RegExpExecArray | null;
      const rpcRe = new RegExp(rpcPattern.source, 'g');
      while ((rpcMatch = rpcRe.exec(serviceBody)) !== null) {
        operations.push({
          id: `${serviceName}.${rpcMatch[1]}`,
          method: 'POST',
          path: `/${serviceName}/${rpcMatch[1]}`,
        });
      }
    }

    return operations;
  }

  async resolveReferences(contractPath: string): Promise<string[]> {
    try {
      const source = await readFile(contractPath, 'utf-8');
      const dir = dirname(contractPath);
      const importPattern = /^import\s+['"](.+?)['"]\s*;/gm;
      const refs: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = importPattern.exec(source)) !== null) {
        const imported = match[1];
        if (!imported.startsWith('google/')) {
          refs.push(resolve(join(dir, imported)));
        }
      }
      return refs;
    } catch {
      return [];
    }
  }
}
