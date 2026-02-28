import type { ContractAdapter, ContractFormat } from '../types/index.js';
import { OpenAPIAdapter } from './openapi.js';
import { GraphQLAdapter } from './graphql.js';
import { TRPCAdapter } from './trpc.js';
import { ProtobufAdapter } from './protobuf.js';

const adapters: Record<ContractFormat, () => ContractAdapter> = {
  openapi: () => new OpenAPIAdapter(),
  graphql: () => new GraphQLAdapter(),
  trpc: () => new TRPCAdapter(),
  protobuf: () => new ProtobufAdapter(),
};

export function getAdapter(format: ContractFormat): ContractAdapter {
  const factory = adapters[format];
  if (!factory) {
    throw new Error(`Unsupported contract format: ${format}`);
  }
  return factory();
}

const extensionMap: Record<string, ContractFormat> = {
  '.json': 'openapi',
  '.yaml': 'openapi',
  '.yml': 'openapi',
  '.graphql': 'graphql',
  '.gql': 'graphql',
  '.proto': 'protobuf',
  '.ts': 'trpc',
};

export function detectFormat(filePath: string): ContractFormat | null {
  const ext = filePath.slice(filePath.lastIndexOf('.'));
  return extensionMap[ext] ?? null;
}
