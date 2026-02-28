export type Phase = 'local' | 'ci' | 'postdeploy';

export type Verdict = 'GREEN' | 'RED';

export type ContractFormat = 'openapi' | 'graphql' | 'trpc' | 'protobuf';

export interface CheckResult {
  check: string;
  status: Verdict;
  evidence: string;
  reason?: string;
  durationMs: number;
}

export interface GateResult {
  phase: Phase;
  verdict: Verdict;
  results: CheckResult[];
  contractHash: string | null;
  timestamp: string;
}

export interface TransportConfig {
  base_url: string;
  headers?: Record<string, string>;
  timeout_ms: number;
}

export interface BuildManifestConfig {
  entry_url: string;
  contract_hash_variable?: string;
  transport?: TransportConfig;
}

export interface ProviderMatrixEntry {
  provider: string;
  frontend_package: string;
  backend_package?: string;
  backend_env?: string;
  required_version: string;
}

export interface SurfaceConfig {
  type: 'backend' | 'frontend' | 'db' | 'worker' | 'gateway' | string;
  root: string;
  routes_glob?: string;
  meta_endpoint?: string;
  source_glob?: string;
  forbidden_patterns?: string[];
  generated_client_module?: string;
  transport?: TransportConfig;
  build_manifest?: BuildManifestConfig;
}

export interface ExceptionConfig {
  check: string;
  surface: string;
  pattern?: string;
  file?: string;
  reason: string;
  owner: string;
  expiry: string;
}

export interface CriticalPath {
  name: string;
  steps: string[];
}

export interface RuntimeIdentityConfig {
  container_image_digest: string;
  os_architecture: string;
}

export interface ObservabilityProviderConfig {
  base_url: string;
  query_param?: string;
}

export interface ObservabilityConfig {
  datadog?: ObservabilityProviderConfig;
  splunk?: ObservabilityProviderConfig;
}

export interface AuthConfig {
  guest_transport: TransportConfig;
}

export interface AuthProtectedOperation {
  operation: string;
  path: string;
  method: string;
  required_role: string;
}

export interface AuthProbeResult {
  operation: string;
  required_role: string;
  probe_status: number;
  result: 'pass' | 'fail';
}

export interface ContractInvariant {
  operation: string;
  path: string;
  invariant_expression: string;
  scope?: string;
}

export interface InvariantResult {
  operation: string;
  invariant: string;
  status: 'pass' | 'fail';
  evidence?: string;
}

export interface PbtScenarioResult {
  operation: string;
  status: 'pass' | 'fail';
  seed?: string;
  failing_input?: unknown;
  evidence?: string;
  reason?: string;
}

export interface PbtReport {
  contract_hash: string;
  total_scenarios: number;
  operations_tested: string[];
  invariants_checked: string[];
  results: PbtScenarioResult[];
  generated_at: string;
  workbook_cli_version?: string;
}

export interface WorkbookConfig {
  contract: {
    format: ContractFormat;
    path: string;
  };
  surfaces: Record<string, SurfaceConfig>;
  artifacts: {
    dir: string;
  };
  checks: Record<Phase, string[]>;
  critical_paths?: CriticalPath[];
  exceptions?: ExceptionConfig[];
  provider_matrix?: ProviderMatrixEntry[];
  runtime_identity?: RuntimeIdentityConfig;
  observability?: ObservabilityConfig;
  auth?: AuthConfig;
  quality?: {
    pbt_min_scenarios?: number;
  };
}

export interface ContractProof {
  contract_hash: string;
  generator: string;
  generator_version: string;
  generated_at: string;
  files: string[];
  workbook_cli_version?: string;
}

export interface ConformanceReport {
  contract_hash: string;
  total: number;
  passed: number;
  failed: number;
  results: ConformanceTestResult[];
  generated_at: string;
  workbook_cli_version?: string;
  error_results?: ErrorResult[];
  auth_probes?: AuthProbeResult[];
  invariant_results?: InvariantResult[];
}

export interface ConformanceTestResult {
  operation: string;
  method: string;
  path: string;
  status: 'pass' | 'fail';
  reason?: string;
}

export interface ErrorResult {
  operation: string;
  method: string;
  path: string;
  response_code: string;
  status: 'pass' | 'fail';
  reason?: string;
  evidence?: string;
}

export interface UsageReport {
  contract_hash: string;
  operations_used: string[];
  operations_available: string[];
  unknown_operations: string[];
  generated_at: string;
  workbook_cli_version?: string;
}

export interface SmokeReport {
  contract_hash: string;
  critical_paths: SmokePathResult[];
  generated_at: string;
  workbook_cli_version?: string;
}

export interface SmokePathResult {
  name: string;
  status: 'pass' | 'fail';
  steps: SmokeStepResult[];
}

export interface SmokeStepResult {
  operation: string;
  status: 'pass' | 'fail';
  response_code?: number;
  reason?: string;
}

export interface MigrationProof {
  previous_hash: string;
  new_hash: string;
  change_type: 'additive' | 'breaking';
  migration_description: string;
  attested_by: string;
  attested_at: string;
  workbook_cli_version?: string;
}

export interface HashAlignmentResult {
  expected_hash: string;
  backend_hash: string | null;
  frontend_hash: string | null;
  aligned: boolean;
}

export interface CheckContext {
  config: WorkbookConfig;
  projectRoot: string;
  contractHash: string | null;
  contractHashError: string | null;
  phase: Phase;
  adapter: ContractAdapter;
}

export interface ContractAdapter {
  format: ContractFormat;
  validate(contractPath: string): Promise<{ valid: boolean; errors: string[] }>;
  extractOperations(contractPath: string): Promise<ContractOperation[]>;
  extractErrorSchema(contractPath: string): Promise<ErrorSchemaInfo | null>;
  resolveReferences(contractPath: string): Promise<string[]>;
  extractResourceLimits(contractPath: string): Promise<ResourceLimit[]>;
  extractAuthProtectedOperations(contractPath: string): Promise<AuthProtectedOperation[]>;
  extractInvariants(contractPath: string): Promise<ContractInvariant[]>;
}

export interface ContractOperation {
  id: string;
  method: string;
  path: string;
  summary?: string;
}

export interface ErrorSchemaInfo {
  schema: Record<string, unknown>;
  applies_to: string[];
}

export interface ResourceLimit {
  operation: string;
  path: string;
  constraint: string;
  limit: number;
}

export interface ResourceLimitsReport {
  contract_hash: string;
  results: ResourceLimitResult[];
  generated_at: string;
  workbook_cli_version?: string;
}

export interface RuntimeEnvReport {
  container_image_digest: string;
  os_architecture: string;
  node_version?: string;
  contract_hash: string;
  generated_at: string;
  workbook_cli_version?: string;
}

export interface BinaryAttestation {
  expected_binary_checksum: string;
  contract_hash: string;
  generated_at: string;
  workbook_cli_version?: string;
}

export interface ResourceLimitResult {
  operation: string;
  path?: string;
  constraint: string;
  limit: number;
  status: 'pass' | 'fail';
  evidence: string;
}

export type CheckFn = (ctx: CheckContext) => Promise<CheckResult>;
