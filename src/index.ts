#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import { resolve, join } from 'node:path';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { loadConfig } from './config/loader.js';
import { getAdapter } from './adapters/registry.js';
import { runChecks } from './core/check-runner.js';
import { buildGateResult, computeVerdict } from './core/verdict.js';
import { computeResolvedContractHash } from './core/hash.js';
import { buildLogDeepLinks } from './core/observability.js';
import { postRemediationWebhook } from './core/remediation.js';
import type { Phase, GateResult, CheckResult, WorkbookConfig } from './types/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PREVIOUS_HASH_FILE = '.workbook-previous-hash';
const HASH_RE = /^[a-f0-9]{64}$/;

const program = new Command();

program
  .name('workbook')
  .description('Universal contract-first development gate — GREEN/RED, no gray.')
  .version('1.0.0');

async function computeProjectContractHash(
  root: string,
  config: WorkbookConfig,
): Promise<string> {
  const adapter = getAdapter(config.contract.format);
  const contractPath = join(root, config.contract.path);
  const { hash } = await computeResolvedContractHash(
    contractPath,
    config.contract.format,
    p => adapter.resolveReferences(p),
  );
  return hash;
}

async function writeFileAtomic(path: string, content: string): Promise<void> {
  const tempPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tempPath, content, { encoding: 'utf-8', mode: 0o600 });
  await rename(tempPath, path);
}

// ─── workbook init ───────────────────────────────────────────────────────────

program
  .command('init')
  .description('Initialize a workbook.yaml in the current directory')
  .option('-d, --dir <path>', 'Project root directory', '.')
  .action(async (opts: { dir: string }) => {
    const root = resolve(opts.dir);
    const destPath = join(root, 'workbook.yaml');

    try {
      await readFile(destPath, 'utf-8');
      console.log(chalk.yellow('workbook.yaml already exists. Skipping.'));
      return;
    } catch {
      // Does not exist — proceed
    }

    const templatePath = join(__dirname, 'templates', 'workbook.yaml');
    let template: string;
    try {
      template = await readFile(templatePath, 'utf-8');
    } catch {
      const fallbackPath = join(__dirname, '..', 'src', 'templates', 'workbook.yaml');
      template = await readFile(fallbackPath, 'utf-8');
    }

    await writeFile(destPath, template, 'utf-8');

    const artifactsDir = join(root, 'artifacts');
    await mkdir(join(artifactsDir, 'backend'), { recursive: true });
    await mkdir(join(artifactsDir, 'frontend'), { recursive: true });
    await mkdir(join(artifactsDir, 'smoke'), { recursive: true });

    console.log(chalk.green('Created workbook.yaml'));
    console.log(chalk.green('Created artifacts/ directories'));
    console.log('');
    console.log('Next steps:');
    console.log('  1. Edit workbook.yaml to match your project structure');
    console.log('  2. Run ' + chalk.cyan('workbook status') + ' to see current gate state');
    console.log('  3. Run ' + chalk.cyan('workbook gate --phase local') + ' to enforce the gate');
  });

// ─── workbook status ─────────────────────────────────────────────────────────

program
  .command('status')
  .description('Show current gate status for all phases (non-blocking)')
  .option('-d, --dir <path>', 'Project root directory', '.')
  .option('--json', 'Output as JSON')
  .action(async (opts: { dir: string; json: boolean }) => {
    const root = resolve(opts.dir);

    let config;
    try {
      config = await loadConfig(root);
    } catch (err) {
      if (opts.json) {
        console.log(JSON.stringify({ error: String(err) }));
      } else {
        console.error(chalk.red(String(err)));
      }
      return;
    }

    let contractHash: string | null = null;
    try {
      contractHash = await computeProjectContractHash(root, config);
    } catch {
      // Will be caught by contract-hash check
    }

    const phases: Phase[] = ['local', 'ci', 'postdeploy'];
    const allResults: Record<string, GateResult> = {};

    for (const phase of phases) {
      const checks = config.checks[phase];
      if (!checks || checks.length === 0) continue;

      const adapter = getAdapter(config.contract.format);
      const results = await runChecks(config, root, phase, adapter);
      allResults[phase] = buildGateResult(phase, results, contractHash);
    }

    if (opts.json) {
      console.log(JSON.stringify(allResults, null, 2));
      return;
    }

    console.log('');
    console.log(chalk.bold('Workbook Gate Status'));
    console.log(chalk.dim(`Contract: ${config.contract.path} (${config.contract.format})`));
    if (contractHash) {
      console.log(chalk.dim(`Hash: ${contractHash}`));
    }
    console.log('');

    for (const [phase, gate] of Object.entries(allResults)) {
      const icon = gate.verdict === 'GREEN' ? chalk.green('GREEN') : chalk.red('RED');
      console.log(`${chalk.bold(phase.toUpperCase())} ${icon}`);

      for (const r of gate.results) {
        const status = r.status === 'GREEN' ? chalk.green('  ✓') : chalk.red('  ✗');
        console.log(`${status} ${r.check} ${chalk.dim(`(${r.durationMs.toFixed(0)}ms)`)}`);
        if (r.status === 'RED' && r.reason) {
          console.log(chalk.red(`    ${r.reason}`));
        }
      }
      console.log('');
    }
  });

// ─── workbook gate ───────────────────────────────────────────────────────────

program
  .command('gate')
  .description('Run gate checks for a specific phase — exits non-zero on RED')
  .requiredOption('-p, --phase <phase>', 'Phase to run: local, ci, or postdeploy')
  .option('-d, --dir <path>', 'Project root directory', '.')
  .option('--json', 'Output as JSON')
  .option('-r, --on-red <webhook_url>', 'POST failure payload to webhook when verdict is RED')
  .action(async (opts: { phase: string; dir: string; json: boolean; onRed?: string }) => {
    const root = resolve(opts.dir);
    const phase = opts.phase as Phase;

    if (!['local', 'ci', 'postdeploy'].includes(phase)) {
      console.error(chalk.red(`Invalid phase: "${phase}". Must be local, ci, or postdeploy.`));
      process.exit(1);
    }

    let config;
    try {
      config = await loadConfig(root);
    } catch (err) {
      if (opts.json) {
        console.log(JSON.stringify({ verdict: 'RED', error: String(err) }));
      } else {
        console.error(chalk.red(String(err)));
      }
      process.exit(1);
    }

    const adapter = getAdapter(config.contract.format);
    const results = await runChecks(config, root, phase, adapter);

    let contractHash: string | null = null;
    try {
      contractHash = await computeProjectContractHash(root, config);
    } catch {
      // Already covered by contract-hash check
    }

    const gate = buildGateResult(phase, results, contractHash);

    if (opts.json) {
      console.log(JSON.stringify(gate, null, 2));
    } else {
      printGateResult(gate, config, contractHash);
    }

    if (gate.verdict === 'RED') {
      if (opts.onRed) {
        await postRemediationWebhook(gate, opts.onRed);
      }
      process.exit(1);
    }
  });

// ─── workbook mock ───────────────────────────────────────────────────────────

program
  .command('mock')
  .description('Start a contract-based mock server (OpenAPI: Prism, GraphQL: yoga)')
  .option('-d, --dir <path>', 'Project root directory', '.')
  .option('-p, --port <port>', 'Port for mock server', '4010')
  .action(async (opts: { dir: string; port: string }) => {
    const root = resolve(opts.dir);
    const port = parseInt(opts.port, 10);
    if (Number.isNaN(port) || port < 1 || port > 65535) {
      console.error(chalk.red(`Invalid port: ${opts.port}`));
      process.exit(1);
    }

    let config;
    try {
      config = await loadConfig(root);
    } catch (err) {
      console.error(chalk.red(String(err)));
      process.exit(1);
    }

    const contractPath = join(root, config.contract.path);
    const { runMockServer } = await import('./commands/mock.js');
    await runMockServer(contractPath, config.contract.format, port);
  });

// ─── workbook hash ───────────────────────────────────────────────────────────

program
  .command('hash')
  .description('Compute and print the canonical contract hash')
  .option('-d, --dir <path>', 'Project root directory', '.')
  .action(async (opts: { dir: string }) => {
    const root = resolve(opts.dir);

    let config;
    try {
      config = await loadConfig(root);
    } catch (err) {
      console.error(chalk.red(String(err)));
      process.exit(1);
    }

    try {
      const hash = await computeProjectContractHash(root, config);
      console.log(hash);
    } catch (err) {
      console.error(chalk.red(`Cannot compute hash: ${String(err)}`));
      process.exit(1);
    }
  });

// ─── workbook baseline ───────────────────────────────────────────────────────

const baseline = program
  .command('baseline')
  .description('Manage breaking-change baseline hash');

baseline
  .command('show')
  .description('Print baseline hash from .workbook-previous-hash')
  .option('-d, --dir <path>', 'Project root directory', '.')
  .option('--json', 'Output as JSON')
  .action(async (opts: { dir: string; json: boolean }) => {
    const root = resolve(opts.dir);
    const baselinePath = join(root, PREVIOUS_HASH_FILE);

    let hash: string;
    try {
      hash = (await readFile(baselinePath, 'utf-8')).trim();
    } catch (err) {
      const message = `Baseline file not found: ${baselinePath} (${String(err)})`;
      if (opts.json) {
        console.log(JSON.stringify({ error: message }));
      } else {
        console.error(chalk.red(message));
      }
      process.exit(1);
      return;
    }

    if (!HASH_RE.test(hash)) {
      const message = `Invalid baseline hash in ${baselinePath}: "${hash}"`;
      if (opts.json) {
        console.log(JSON.stringify({ error: message }));
      } else {
        console.error(chalk.red(message));
      }
      process.exit(1);
      return;
    }

    if (opts.json) {
      console.log(JSON.stringify({ baseline_hash: hash }, null, 2));
      return;
    }

    console.log(hash);
  });

baseline
  .command('update')
  .description('Write current canonical contract hash to .workbook-previous-hash')
  .option('-d, --dir <path>', 'Project root directory', '.')
  .option('--json', 'Output as JSON')
  .action(async (opts: { dir: string; json: boolean }) => {
    const root = resolve(opts.dir);
    const baselinePath = join(root, PREVIOUS_HASH_FILE);

    let config: WorkbookConfig;
    try {
      config = await loadConfig(root);
    } catch (err) {
      const message = String(err);
      if (opts.json) {
        console.log(JSON.stringify({ error: message }));
      } else {
        console.error(chalk.red(message));
      }
      process.exit(1);
      return;
    }

    let hash: string;
    try {
      hash = await computeProjectContractHash(root, config);
    } catch (err) {
      const message = `Cannot compute hash: ${String(err)}`;
      if (opts.json) {
        console.log(JSON.stringify({ error: message }));
      } else {
        console.error(chalk.red(message));
      }
      process.exit(1);
      return;
    }

    try {
      await writeFileAtomic(baselinePath, `${hash}\n`);
    } catch (err) {
      const message = `Cannot write baseline file: ${String(err)}`;
      if (opts.json) {
        console.log(JSON.stringify({ error: message }));
      } else {
        console.error(chalk.red(message));
      }
      process.exit(1);
      return;
    }

    if (opts.json) {
      console.log(JSON.stringify({
        baseline_file: baselinePath,
        baseline_hash: hash,
      }, null, 2));
      return;
    }

    console.log(chalk.green(`Updated ${PREVIOUS_HASH_FILE}`));
    console.log(hash);
  });

// ─── Output helpers ──────────────────────────────────────────────────────────

function printGateResult(
  gate: GateResult,
  config: WorkbookConfig,
  contractHash: string | null,
): void {
  console.log('');
  const verdict = gate.verdict === 'GREEN'
    ? chalk.bgGreen.black.bold(' GREEN ')
    : chalk.bgRed.white.bold(' RED ');

  console.log(`${chalk.bold(gate.phase.toUpperCase())} Gate: ${verdict}`);
  console.log('');

  for (const r of gate.results) {
    printCheckResult(r);
  }

  console.log('');
  const total = gate.results.length;
  const passed = gate.results.filter(r => r.status === 'GREEN').length;
  const failed = total - passed;

  if (failed > 0) {
    console.log(chalk.red(`${failed}/${total} check(s) RED`));

    const deepLinks = contractHash
      ? buildLogDeepLinks(contractHash, config.observability)
      : [];
    if (deepLinks.length > 0) {
      console.log('');
      console.log(chalk.dim('Logs (filtered by contract_hash):'));
      for (const url of deepLinks) {
        console.log(chalk.cyan(`  ${url}`));
      }
    }
  } else {
    console.log(chalk.green(`${passed}/${total} check(s) GREEN`));
  }
}

function printCheckResult(r: CheckResult): void {
  const icon = r.status === 'GREEN' ? chalk.green('✓') : chalk.red('✗');
  const dur = chalk.dim(`${r.durationMs.toFixed(0)}ms`);
  console.log(`  ${icon} ${r.check} ${dur}`);

  if (r.status === 'RED') {
    if (r.reason) {
      console.log(chalk.red(`    Reason: ${r.reason}`));
    }
    console.log(chalk.dim(`    Evidence: ${r.evidence}`));
  }
}

program.parse();
