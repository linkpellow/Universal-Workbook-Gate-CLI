import { readFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type {
  WorkbookConfig,
  ContractProof,
  ConformanceReport,
  UsageReport,
  SmokeReport,
  MigrationProof,
  ResourceLimitsReport,
  RuntimeEnvReport,
  BinaryAttestation,
  PbtReport,
} from '../types/index.js';

const ContractProofSchema = z.object({
  contract_hash: z.string().min(1),
  generator: z.string().min(1),
  generator_version: z.string().min(1),
  generated_at: z.string().min(1),
  files: z.array(z.string()),
  workbook_cli_version: z.string().optional(),
});

const ConformanceResultSchema = z.object({
  operation: z.string(),
  method: z.string(),
  path: z.string(),
  status: z.enum(['pass', 'fail']),
  reason: z.string().optional(),
});

const ConformanceReportSchema = z.object({
  contract_hash: z.string().min(1),
  total: z.number().int().min(0),
  passed: z.number().int().min(0),
  failed: z.number().int().min(0),
  results: z.array(ConformanceResultSchema),
  generated_at: z.string().min(1),
  workbook_cli_version: z.string().optional(),
  auth_probes: z.array(z.object({
    operation: z.string(),
    required_role: z.string(),
    probe_status: z.number(),
    result: z.enum(['pass', 'fail']),
  })).optional(),
  error_results: z.array(z.object({
    operation: z.string(),
    method: z.string(),
    path: z.string(),
    response_code: z.string(),
    status: z.enum(['pass', 'fail']),
    reason: z.string().optional(),
    evidence: z.string().optional(),
  })).optional(),
  invariant_results: z.array(z.object({
    operation: z.string(),
    invariant: z.string(),
    status: z.enum(['pass', 'fail']),
    evidence: z.string().optional(),
  })).optional(),
}).superRefine((data, refinementCtx) => {
  const expectedTotal = data.passed + data.failed;
  if (expectedTotal !== data.total) {
    refinementCtx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['total'],
      message: `Evidence integrity violation: passed + failed (${expectedTotal}) must equal total (${data.total})`,
    });
  }

  if (data.results.length !== data.total) {
    refinementCtx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['results'],
      message: `Evidence integrity violation: results length (${data.results.length}) must equal total (${data.total})`,
    });
  }

  const passedCount = data.results.filter(r => r.status === 'pass').length;
  const failedCount = data.results.filter(r => r.status === 'fail').length;

  if (passedCount !== data.passed) {
    refinementCtx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['passed'],
      message: `Evidence integrity violation: passed (${data.passed}) must equal pass results count (${passedCount})`,
    });
  }

  if (failedCount !== data.failed) {
    refinementCtx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['failed'],
      message: `Evidence integrity violation: failed (${data.failed}) must equal fail results count (${failedCount})`,
    });
  }
});

const UsageReportSchema = z.object({
  contract_hash: z.string().min(1),
  operations_used: z.array(z.string()),
  operations_available: z.array(z.string()),
  unknown_operations: z.array(z.string()),
  generated_at: z.string().min(1),
  workbook_cli_version: z.string().optional(),
});

const SmokeReportSchema = z.object({
  contract_hash: z.string().min(1),
  critical_paths: z.array(z.object({
    name: z.string(),
    status: z.enum(['pass', 'fail']),
    steps: z.array(z.object({
      operation: z.string(),
      status: z.enum(['pass', 'fail']),
      response_code: z.number().optional(),
      reason: z.string().optional(),
    })),
  })),
  generated_at: z.string().min(1),
  workbook_cli_version: z.string().optional(),
});

const MigrationProofSchema = z.object({
  previous_hash: z.string().min(1),
  new_hash: z.string().min(1),
  change_type: z.enum(['additive', 'breaking']),
  migration_description: z.string().min(1),
  attested_by: z.string().min(1),
  attested_at: z.string().min(1),
  workbook_cli_version: z.string().optional(),
});

const ResourceLimitsReportSchema = z.object({
  contract_hash: z.string().min(1),
  results: z.array(z.object({
    operation: z.string(),
    path: z.string().optional(),
    constraint: z.string(),
    limit: z.number(),
    status: z.enum(['pass', 'fail']),
    evidence: z.string(),
  })),
  generated_at: z.string().min(1),
  workbook_cli_version: z.string().optional(),
});

const RuntimeEnvReportSchema = z.object({
  container_image_digest: z.string().min(1),
  os_architecture: z.string().min(1),
  node_version: z.string().optional(),
  contract_hash: z.string().min(1),
  generated_at: z.string().min(1),
  workbook_cli_version: z.string().optional(),
});

const BinaryAttestationSchema = z.object({
  expected_binary_checksum: z.string().min(1),
  contract_hash: z.string().min(1),
  generated_at: z.string().min(1),
  workbook_cli_version: z.string().optional(),
});

const PbtReportSchema = z.object({
  contract_hash: z.string().min(64).max(64),
  total_scenarios: z.number().int().min(1),
  operations_tested: z.array(z.string()).min(1),
  invariants_checked: z.array(z.string()),
  results: z.array(z.object({
    operation: z.string(),
    status: z.enum(['pass', 'fail']),
    seed: z.string().optional(),
    failing_input: z.any().optional(),
    evidence: z.string().optional(),
    reason: z.string().optional(),
  })),
  generated_at: z.string().datetime(),
  workbook_cli_version: z.string().optional(),
});

export const ArtifactSchemas = {
  'contract-proof': ContractProofSchema,
  'conformance-report': ConformanceReportSchema,
  'usage-report': UsageReportSchema,
  'smoke-report': SmokeReportSchema,
  'migration-proof': MigrationProofSchema,
  'resource-limits-report': ResourceLimitsReportSchema,
  'runtime-env-report': RuntimeEnvReportSchema,
  'binary-attestation': BinaryAttestationSchema,
  'pbt-report': PbtReportSchema,
} as const;

export type ArtifactType = keyof typeof ArtifactSchemas;

interface ArtifactTypeMap {
  'contract-proof': ContractProof;
  'conformance-report': ConformanceReport;
  'usage-report': UsageReport;
  'smoke-report': SmokeReport;
  'migration-proof': MigrationProof;
  'resource-limits-report': ResourceLimitsReport;
  'runtime-env-report': RuntimeEnvReport;
  'binary-attestation': BinaryAttestation;
  'pbt-report': PbtReport;
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function readArtifact<T extends ArtifactType>(
  config: WorkbookConfig,
  projectRoot: string,
  surface: string,
  artifactType: T,
): Promise<{ data: ArtifactTypeMap[T]; raw: string } | { error: string }> {
  const artifactDir = join(projectRoot, config.artifacts.dir, surface);
  const filePath = join(artifactDir, `${artifactType}.json`);

  if (!(await fileExists(filePath))) {
    return { error: `Artifact missing: ${filePath}` };
  }

  let raw: string;
  try {
    raw = await readFile(filePath, 'utf-8');
  } catch (err) {
    return { error: `Cannot read artifact: ${filePath} — ${String(err)}` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: `Invalid JSON in artifact: ${filePath}` };
  }

  const schema = ArtifactSchemas[artifactType];
  const result = schema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
    return { error: `Artifact schema invalid: ${filePath} — ${issues}` };
  }

  return { data: result.data as ArtifactTypeMap[T], raw };
}
