import { readFile } from 'node:fs/promises';
import { BaseAdapter } from './base.js';
import type { ContractFormat, ContractOperation } from '../types/index.js';

export class TRPCAdapter extends BaseAdapter {
  format: ContractFormat = 'trpc';

  async validate(contractPath: string): Promise<{ valid: boolean; errors: string[] }> {
    try {
      const source = await readFile(contractPath, 'utf-8');
      if (!source.includes('router') && !source.includes('procedure')) {
        return { valid: false, errors: ['File does not appear to be a tRPC router definition'] };
      }
      return { valid: true, errors: [] };
    } catch (err) {
      return { valid: false, errors: [String(err)] };
    }
  }

  async extractOperations(contractPath: string): Promise<ContractOperation[]> {
    const source = await readFile(contractPath, 'utf-8');
    const operations: ContractOperation[] = [];

    const queryPattern = /(\w+)\s*:\s*(?:public)?(?:Procedure|t\.procedure)[\s\S]*?\.query/g;
    const mutationPattern = /(\w+)\s*:\s*(?:public)?(?:Procedure|t\.procedure)[\s\S]*?\.mutation/g;
    const procedurePattern = /['"](\w+)['"]\s*[:,]/g;

    let match: RegExpExecArray | null;

    while ((match = queryPattern.exec(source)) !== null) {
      operations.push({
        id: match[1],
        method: 'GET',
        path: `/${match[1]}`,
      });
    }

    while ((match = mutationPattern.exec(source)) !== null) {
      operations.push({
        id: match[1],
        method: 'POST',
        path: `/${match[1]}`,
      });
    }

    if (operations.length === 0) {
      while ((match = procedurePattern.exec(source)) !== null) {
        operations.push({
          id: match[1],
          method: 'POST',
          path: `/${match[1]}`,
        });
      }
    }

    return operations;
  }
}
