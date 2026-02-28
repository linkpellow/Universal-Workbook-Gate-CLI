import SwaggerParser from '@apidevtools/swagger-parser';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { BaseAdapter } from './base.js';
import type { AuthProtectedOperation, ContractFormat, ContractInvariant, ContractOperation, ErrorSchemaInfo, ResourceLimit } from '../types/index.js';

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
    const raw = await readFile(contractPath, 'utf-8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = parseYaml(raw);
    }

    const content = parsed as Record<string, unknown>;
    const components = content.components as Record<string, unknown> | undefined;
    const schemas = components?.schemas as Record<string, unknown> | undefined;
    const errorSchema = schemas?.Error ?? schemas?.ErrorResponse;
    if (!errorSchema || typeof errorSchema !== 'object') {
      return null;
    }

    return {
      schema: errorSchema as Record<string, unknown>,
      applies_to: ['4xx', '5xx'],
    };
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

  async extractAuthProtectedOperations(contractPath: string): Promise<AuthProtectedOperation[]> {
    const api = await SwaggerParser.dereference(contractPath) as Record<string, unknown>;
    const paths = (api.paths ?? {}) as Record<string, Record<string, unknown>>;
    const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
    const result: AuthProtectedOperation[] = [];

    for (const [pathStr, pathItem] of Object.entries(paths)) {
      for (const method of methods) {
        const op = pathItem[method] as Record<string, unknown> | undefined;
        if (!op) continue;

        const requiredRole = op['x-required-role'];
        if (typeof requiredRole !== 'string' || !requiredRole) continue;

        const operationId = (op.operationId as string) ?? `${method.toUpperCase()} ${pathStr}`;
        result.push({
          operation: operationId,
          path: pathStr,
          method: method.toUpperCase(),
          required_role: requiredRole,
        });
      }
    }

    return result;
  }

  async extractInvariants(contractPath: string): Promise<ContractInvariant[]> {
    const api = await SwaggerParser.dereference(contractPath) as Record<string, unknown>;
    const paths = (api.paths ?? {}) as Record<string, Record<string, unknown>>;
    const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
    const result: ContractInvariant[] = [];

    for (const [pathStr, pathItem] of Object.entries(paths)) {
      for (const method of methods) {
        const op = pathItem[method] as Record<string, unknown> | undefined;
        if (!op) continue;

        const operationId = (op.operationId as string) ?? `${method.toUpperCase()} ${pathStr}`;

        const invariant = op['x-invariant'];
        if (typeof invariant === 'string' && invariant) {
          result.push({
            operation: operationId,
            path: pathStr,
            invariant_expression: invariant,
            scope: 'operation',
          });
        }

        const respSchema = op.responses as Record<string, unknown> | undefined;
        const okSchema = respSchema?.['200'] as Record<string, unknown> | undefined;
        const content = okSchema?.content as Record<string, unknown> | undefined;
        const jsonSchema = content?.['application/json'] as Record<string, unknown> | undefined;
        const schemaRef = jsonSchema?.schema;
        if (schemaRef && typeof schemaRef === 'object' && schemaRef !== null) {
          const schema = schemaRef as Record<string, unknown>;
          const schemaInvariant = schema['x-invariant'];
          if (typeof schemaInvariant === 'string' && schemaInvariant) {
            result.push({
              operation: operationId,
              path: pathStr,
              invariant_expression: schemaInvariant,
              scope: 'response',
            });
          }
        }
      }
    }

    return result;
  }
}
