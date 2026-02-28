import { join } from 'node:path';
import type { CheckContext, CheckResult } from '../types/index.js';
import { readArtifact, fileExists } from '../core/evidence.js';
import { readFile } from 'node:fs/promises';

const PREVIOUS_HASH_FILE = '.workbook-previous-hash';
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export async function checkBreakingChange(ctx: CheckContext): Promise<CheckResult> {
  const start = performance.now();

  if (!ctx.contractHash) {
    return {
      check: 'breaking-change',
      status: 'RED',
      evidence: 'Contract hash not available',
      reason: 'Cannot check for breaking changes without contract hash',
      durationMs: performance.now() - start,
    };
  }

  const prevHashPath = join(ctx.projectRoot, PREVIOUS_HASH_FILE);
  if (!(await fileExists(prevHashPath))) {
    return {
      check: 'breaking-change',
      status: 'GREEN',
      evidence: `No previous hash found at ${PREVIOUS_HASH_FILE}. Run "workbook baseline update" after approved release to initialize baseline.`,
      durationMs: performance.now() - start,
    };
  }

  const previousHash = (await readFile(prevHashPath, 'utf-8')).trim();
  if (!SHA256_HEX_RE.test(previousHash)) {
    return {
      check: 'breaking-change',
      status: 'RED',
      evidence: `Invalid baseline hash in ${PREVIOUS_HASH_FILE}: "${previousHash}"`,
      reason: 'Baseline file must contain a lowercase 64-char SHA-256 hash',
      durationMs: performance.now() - start,
    };
  }

  if (previousHash === ctx.contractHash) {
    return {
      check: 'breaking-change',
      status: 'GREEN',
      evidence: 'Contract hash unchanged — no breaking change attestation needed',
      durationMs: performance.now() - start,
    };
  }

  const migration = await readArtifact(ctx.config, ctx.projectRoot, 'backend', 'migration-proof');

  if ('error' in migration) {
    return {
      check: 'breaking-change',
      status: 'RED',
      evidence: `Contract hash changed (${previousHash} → ${ctx.contractHash}) but no migration-proof.json: ${migration.error}`,
      reason: 'Contract changed without breaking change attestation',
      durationMs: performance.now() - start,
    };
  }

  if (migration.data.previous_hash !== previousHash || migration.data.new_hash !== ctx.contractHash) {
    return {
      check: 'breaking-change',
      status: 'RED',
      evidence: `Migration proof hashes don't match: proof=(${migration.data.previous_hash}→${migration.data.new_hash}), actual=(${previousHash}→${ctx.contractHash})`,
      reason: 'Migration proof does not correspond to the actual contract change',
      durationMs: performance.now() - start,
    };
  }

  return {
    check: 'breaking-change',
    status: 'GREEN',
    evidence: `Contract change attested: ${migration.data.change_type} by ${migration.data.attested_by}`,
    durationMs: performance.now() - start,
  };
}
