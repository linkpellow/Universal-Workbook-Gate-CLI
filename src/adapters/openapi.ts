import SwaggerParser from '@apidevtools/swagger-parser';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { BaseAdapter } from './base.js';
import type { ContractFormat, ContractOperation, ErrorSchemaInfo, ResourceLimit } from '../types/index.js';

export class OpenAPIAdapter extends BaseAdapter {
  format: ContractFormat = 'openapi';

  async validate(contractPath: string): Promise<{ valid: boolean; errors: string[] }> {
    try {
      await SwaggerParser.validate(contractPath);
      return { valid: true, errors: [] };
    } catch (err) {
      return { valid: false, errors: [String(err)] };
    }
  }

  async extractOperations(contractPath: string): Promise<ContractOperation[]> {
    const api = await SwaggerParser.dereference(contractPath) as Record<string, unknown>;
    const paths = (api.paths ?? {}) as Record<string, Record<string, unknown>>;
    const operations: ContractOperation[] = [];
    const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

    for (const [pathStr, pathItem] of Object.entries(paths)) {
      for (const method of methods) {
        const op = pathItem[method] as Record<string, unknown> | undefined;
        if (op) {
          operations.push({
            id: (op.operationId as string) ?? `${method.toUpperCase()} ${pathStr}`,
            method: method.toUpperCase(),
            path: pathStr,
            summary: op.summary as string | undefined,
          });
        }
      }
    }

    return operations;
  }

  async extractErrorSchema(contractPath: string): Promise<ErrorSchemaInfo | null> {
    try {
      const raw = await readFile(contractPath, 'utf-8');
      const content = JSON.parse(raw) as Record<string, unknown>;
      const components = content.components as Record<string, unknown> | undefined;
      const schemas = components?.schemas as Record<string, unknown> | undefined;
      const errorSchema = schemas?.Error ?? schemas?.ErrorResponse;
      if (errorSchema) {
        return {
          schema: errorSchema as Record<string, unknown>,
          applies_to: ['4xx', '5xx'],
        };
      }
    } catch {
      // YAML or missing components
    }
    return null;
  }

  async resolveReferences(contractPath: string): Promise<string[]> {
    try {
      const refs = await SwaggerParser.resolve(contractPath);
      const mainAbsolute = resolve(contractPath);
      return refs.paths()
        .map(p => resolve(dirname(contractPath), p))
        .filter(p => p !== mainAbsolute);
    } catch {
      return [];
    }
  }

  async extractResourceLimits(contractPath: string): Promise<ResourceLimit[]> {
    const api = await SwaggerParser.dereference(contractPath) as Record<string, unknown>;
    const paths = (api.paths ?? {}) as Record<string, Record<string, unknown>>;
    const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
    const limits: ResourceLimit[] = [];
    const defaultTimeout = api['x-default-timeout-ms'] as number | undefined;

    for (const [pathStr, pathItem] of Object.entries(paths)) {
      for (const method of methods) {
        const op = pathItem[method] as Record<string, unknown> | undefined;
        if (!op) continue;

        const operationId = (op.operationId as string) ?? `${method.toUpperCase()} ${pathStr}`;

        const maxItems = op['x-max-items'] as number | undefined;
        if (typeof maxItems === 'number') {
          limits.push({ operation: operationId, path: pathStr, constraint: 'x-max-items', limit: maxItems });
        }

        const timeout = (op['x-timeout-ms'] as number) ?? defaultTimeout;
        if (typeof timeout === 'number') {
          limits.push({ operation: operationId, path: pathStr, constraint: 'x-timeout-ms', limit: timeout });
        }

        const respSchema = op.responses as Record<string, unknown> | undefined;
        const okSchema = respSchema?.['200'] as Record<string, unknown> | undefined;
        const content = okSchema?.content as Record<string, unknown> | undefined;
        const jsonSchema = content?.['application/json'] as Record<string, unknown> | undefined;
        const schemaRef = jsonSchema?.schema;
        if (schemaRef && typeof schemaRef === 'object' && schemaRef !== null) {
          const schema = schemaRef as Record<string, unknown>;
          const maxItemsSchema = schema.maxItems ?? (schema as Record<string, unknown>)['x-max-items'];
          if (typeof maxItemsSchema === 'number') {
            limits.push({ operation: operationId, path: pathStr, constraint: 'x-max-items', limit: maxItemsSchema });
          }
        }
      }
    }

    return limits;
  }
}
