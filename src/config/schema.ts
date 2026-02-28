import { z } from 'zod';

const ContractFormatSchema = z.enum(['openapi', 'graphql', 'trpc', 'protobuf']);

const TransportConfigSchema = z.object({
  base_url: z.string().min(1),
  headers: z.record(z.string(), z.string()).optional(),
  timeout_ms: z.number().int().min(0).default(10000),
}).strict();

const BuildManifestConfigSchema = z.object({
  entry_url: z.string().min(1),
  contract_hash_variable: z.string().optional(),
  transport: TransportConfigSchema.optional(),
}).strict();

const SurfaceConfigSchema = z.object({
  type: z.string().min(1),
  root: z.string().min(1),
  routes_glob: z.string().optional(),
  meta_endpoint: z.string().optional(),
  source_glob: z.string().optional(),
  forbidden_patterns: z.array(z.string()).optional(),
  generated_client_module: z.string().optional(),
  transport: TransportConfigSchema.optional(),
  build_manifest: BuildManifestConfigSchema.optional(),
});

const ExceptionConfigSchema = z.object({
  check: z.string().min(1),
  surface: z.string().min(1),
  pattern: z.string().optional(),
  file: z.string().optional(),
  reason: z.string().min(1),
  owner: z.string().min(1),
  expiry: z.string().min(1),
});

const CriticalPathSchema = z.object({
  name: z.string().min(1),
  steps: z.array(z.string().min(1)).min(1),
});

const PhaseSchema = z.array(z.string().min(1));

export const WorkbookConfigSchema = z.object({
  contract: z.object({
    format: ContractFormatSchema,
    path: z.string().min(1),
  }),
  surfaces: z.record(z.string(), SurfaceConfigSchema).refine(
    val => Object.keys(val).length > 0,
    { message: 'At least one surface must be declared' },
  ),
  artifacts: z.object({
    dir: z.string().min(1),
  }),
  checks: z.object({
    local: PhaseSchema.default([]),
    ci: PhaseSchema.default([]),
    postdeploy: PhaseSchema.default([]),
  }),
  critical_paths: z.array(CriticalPathSchema).optional(),
  exceptions: z.array(ExceptionConfigSchema).optional(),
  provider_matrix: z.array(z.object({
    provider: z.string().min(1),
    frontend_package: z.string().min(1),
    backend_package: z.string().optional(),
    backend_env: z.string().optional(),
    required_version: z.string().min(1),
  }).refine(
    (v) => v.backend_package !== undefined || v.backend_env !== undefined,
    { message: 'provider_matrix entry must have backend_package or backend_env' },
  )).optional(),
  runtime_identity: z.object({
    container_image_digest: z.string().min(1),
    os_architecture: z.string().min(1),
  }).strict().optional(),
  auth: z.object({
    guest_transport: TransportConfigSchema,
  }).strict().optional(),
  observability: z.object({
    datadog: z.object({
      base_url: z.string().url(),
      query_param: z.string().optional().default('query'),
    }).strict().optional(),
    splunk: z.object({
      base_url: z.string().url(),
      query_param: z.string().optional().default('q'),
    }).strict().optional(),
  }).strict().optional(),
  quality: z.object({
    pbt_min_scenarios: z.number().int().min(1).optional(),
  }).strict().optional(),
});

export type ParsedWorkbookConfig = z.infer<typeof WorkbookConfigSchema>;
