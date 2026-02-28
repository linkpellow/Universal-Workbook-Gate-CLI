import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import chalk from 'chalk';
import { buildSchema } from 'graphql';
import { createYoga } from 'graphql-yoga';
import { addMocksToSchema } from '@graphql-tools/mock';
import type { ContractFormat } from '../types/index.js';
import { computeDeepContractHash } from '../core/hash.js';

export async function runMockServer(
  contractPath: string,
  contractFormat: ContractFormat,
  port: number,
): Promise<never> {
  const absPath = resolve(contractPath);
  let contractHash: string;
  try {
    const { getAdapter } = await import('../adapters/registry.js');
    const adapter = getAdapter(contractFormat);
    const refs = await adapter.resolveReferences(absPath);
    contractHash = await computeDeepContractHash(absPath, contractFormat, refs);
  } catch {
    contractHash = 'unknown';
  }

  if (contractFormat === 'openapi') {
    return runPrismMock(absPath, port, contractHash);
  }

  if (contractFormat === 'graphql') {
    return runGraphQLMock(absPath, port, contractHash);
  }

  console.error(chalk.red(`Mock server not yet supported for ${contractFormat}`));
  console.error(chalk.dim('Supported formats: openapi, graphql'));
  process.exit(1);
}

function runPrismMock(specPath: string, port: number, contractHash: string): never {
  console.log(chalk.green('Starting Prism mock server...'));
  console.log(chalk.dim(`Contract: ${specPath}`));
  console.log(chalk.dim(`contract_hash: ${contractHash}`));
  console.log(chalk.cyan(`\nMock server at http://127.0.0.1:${port}`));
  console.log(chalk.dim('Press Ctrl+C to stop\n'));

  const child = spawn('npx', ['@stoplight/prism-cli', 'mock', specPath, '-p', String(port), '-d'], {
    stdio: 'inherit',
    shell: true,
  });

  child.on('error', (err) => {
    console.error(chalk.red(`Failed to start Prism: ${String(err)}`));
    process.exit(1);
  });

  child.on('exit', (code) => {
    process.exit(code ?? 1);
  });

  return undefined as never;
}

async function runGraphQLMock(schemaPath: string, port: number, contractHash: string): Promise<never> {
  const schemaSource = await readFile(schemaPath, 'utf-8');
  const schema = buildSchema(schemaSource);
  const mockedSchema = addMocksToSchema({ schema });

  const yoga = createYoga({ schema: mockedSchema });
  const server = createServer(yoga);

  server.listen(port, '127.0.0.1', () => {
    console.log(chalk.green('Starting GraphQL mock server...'));
    console.log(chalk.dim(`Contract: ${schemaPath}`));
    console.log(chalk.dim(`contract_hash: ${contractHash}`));
    console.log(chalk.cyan(`\nMock server at http://127.0.0.1:${port}/graphql`));
    console.log(chalk.dim('Press Ctrl+C to stop\n'));
  });

  return undefined as never;
}
