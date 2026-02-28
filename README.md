# Workbook Gate CLI

A universal, stack-agnostic CLI that enforces contract-first development with **GREEN/RED verdicts only** — no gray, no unknowns.

Supports **OpenAPI**, **GraphQL**, **tRPC**, and **Protobuf** contracts out of the box.

## Quick Start

```bash
# Install
npm install -g workbook-gate

# Initialize in your project
workbook init

# Edit workbook.yaml to match your project structure, then:
workbook status           # See gate state for all phases
workbook gate --phase local  # Enforce the gate (exits non-zero on RED)
workbook hash             # Print canonical contract SHA-256 (contract + refs)
```

## How It Works

1. You declare a **contract** (OpenAPI, GraphQL, tRPC, or Protobuf) as the single source of truth.
2. You declare **surfaces** (backend, frontend, etc.) that consume the contract.
3. Your build tooling produces **evidence artifacts** (JSON files in `artifacts/`) proving each surface was generated from and conforms to the contract.
4. The gate CLI **validates** the contract, verifies evidence, and produces a GREEN or RED verdict.

If any check cannot run, any evidence is missing, or any surface is undeclared — the verdict is **RED**.

## Configuration

Create a `workbook.yaml` in your project root (or run `workbook init`):

```yaml
contract:
  format: openapi          # openapi | graphql | trpc | protobuf
  path: contracts/api.yaml

surfaces:
  backend:
    type: backend
    root: ./backend
    routes_glob: "src/routes/**/*.ts"
    meta_endpoint: /meta/contract
  frontend:
    type: frontend
    root: ./frontend
    source_glob: "src/**/*.{ts,tsx}"
    forbidden_patterns:
      - "fetch\\("
      - "axios\\."

artifacts:
  dir: ./artifacts

checks:
  local:
    - contract-valid
    - contract-hash
    - backend-proof
    - frontend-proof
    - forbidden-patterns
  ci:
    - contract-valid
    - contract-hash
    - backend-proof
    - frontend-proof
    - conformance-report
    - pbt-conformance
    - usage-report
    - forbidden-patterns
    - smoke-report
    - undeclared-routes
    - error-shape
    - breaking-change
    - exceptions
  postdeploy:
    - hash-alignment

quality:
  pbt_min_scenarios: 100

critical_paths:
  - name: "User login"
    steps:
      - "POST /auth/login"
      - "GET /me"

exceptions:
  - check: forbidden-patterns
    surface: frontend
    pattern: "fetch\\("
    file: src/legacy/old-api.ts
    reason: "Legacy module, migration planned"
    owner: team-platform
    expiry: "2026-06-01"

# Optional: CDN integrity (postdeploy)
# frontend.build_manifest:
#   entry_url: https://app.example.com/
#   transport:
#     base_url: https://app.example.com
#     timeout_ms: 15000

# Optional: External provider version pinning
# provider_matrix:
#   - provider: stripe
#     frontend_package: "@stripe/stripe-js"
#     backend_package: stripe
#     required_version: "14.x"

# Optional: Runtime environment pinning (for runtime-env check)
# runtime_identity:
#   container_image_digest: sha256:abc123...
#   os_architecture: linux/amd64

# Optional: Observability deep-links when gate returns RED
# observability:
#   datadog:
#     base_url: https://app.datadoghq.com/logs
#     query_param: query
#   splunk:
#     base_url: https://splunk.example.com/en-US/app/search/search
#     query_param: q
```

**Auth probing** — Add `x-required-role` to operations and configure `auth.guest_transport`:

```yaml
auth:
  guest_transport:
    base_url: https://api.example.com
    headers:
      Authorization: "Bearer $GUEST_TOKEN"

# In OpenAPI: paths.*.*.x-required-role: admin
```

**Property invariants** — Add `x-invariant` to operations or response schemas:

```yaml
# In OpenAPI: x-invariant: "total == price * quantity"
```

**Resource limits in OpenAPI** — Add `x-max-items` or `x-timeout-ms` to operations:

```yaml
paths:
  /users:
    get:
      operationId: listUsers
      x-max-items: 100
      x-timeout-ms: 2000
      responses: { "200": { description: "OK" } }
```

Then produce `artifacts/backend/resource-limits-report.json` proving enforcement.

**PBT quality threshold** — Tune CI generative proof minimum:

```yaml
quality:
  pbt_min_scenarios: 100
```

## Available Checks

| Check | Phase | What it proves |
|---|---|---|
| `contract-valid` | local, ci | Contract file exists and passes schema validation |
| `contract-hash` | local, ci | Canonical SHA-256 hash (contract + refs) is deterministic |
| `backend-proof` | local, ci | `artifacts/backend/contract-proof.json` exists, valid, hash matches |
| `frontend-proof` | local, ci | `artifacts/frontend/contract-proof.json` exists, valid, hash matches |
| `conformance-report` | ci | Backend passes all contract conformance tests |
| `usage-report` | ci | Frontend uses only declared contract operations |
| `forbidden-patterns` | local, ci | No raw fetch/axios in frontend code |
| `smoke-report` | ci | Critical path smoke tests all pass |
| `undeclared-routes` | ci | No backend routes exist outside the contract |
| `error-shape` | ci | OpenAPI error schema exists; all declared non-2xx/default responses have passing `error_results` evidence |
| `breaking-change` | ci | Contract hash changes require migration attestation against `.workbook-previous-hash` baseline |
| `exceptions` | ci | All exceptions have reason, owner, and valid future expiry |
| `hash-alignment` | postdeploy | Deployed backend hash matches expected contract hash |
| `clock-skew` | postdeploy | Server time within 1 second of RTT midpoint-compensated local time (prevents JWT/TTL drift) |
| `runtime-env` | postdeploy | Container digest and OS architecture match build environment |
| `attestation` | postdeploy | Running binary checksum matches build artifact (detects hot-patches) |
| `cdn-integrity` | postdeploy | Live JS bundles contain expected contract_hash (CDN drift detection) |
| `resource-limits` | ci | Contract SLA metadata (x-max-items, x-timeout-ms) enforced |
| `dependency-matrix` | ci | FE/BE third-party SDK versions match approved matrix |
| `auth-probing` | ci | Operations with x-required-role return 403 for Guest token |
| `invariant-conformance` | ci | Property-based invariants (x-invariant) validated in conformance |
| `pbt-conformance` | ci | Generative backend behavioral integrity (hash-aligned, thresholded, reproducible, full op coverage) |

## Evidence Artifacts

Your build tooling must produce these JSON files in `artifacts/`:

### `artifacts/backend/contract-proof.json`

```json
{
  "contract_hash": "<sha256>",
  "generator": "openapi-generator",
  "generator_version": "7.0.0",
  "generated_at": "2026-01-15T10:00:00Z",
  "files": ["src/generated/types.ts", "src/generated/validators.ts"]
}
```

### `artifacts/backend/conformance-report.json`

```json
{
  "contract_hash": "<sha256>",
  "total": 1,
  "passed": 1,
  "failed": 0,
  "results": [
    { "operation": "listUsers", "method": "GET", "path": "/users", "status": "pass" }
  ],
  "generated_at": "2026-01-15T10:00:00Z",
  "auth_probes": [
    { "operation": "getAdminUsers", "required_role": "admin", "probe_status": 403, "result": "pass" }
  ],
  "error_results": [
    {
      "operation": "getUser",
      "method": "GET",
      "path": "/users/{id}",
      "response_code": "404",
      "status": "pass"
    }
  ],
  "invariant_results": [
    { "operation": "getOrder", "invariant": "total == price * quantity", "status": "pass", "evidence": "100 samples" }
  ]
}
```

Add `auth_probes` when using `auth-probing` check (operations with `x-required-role`). Add `error_results` when using `error-shape` (all non-2xx/default responses declared in OpenAPI). Add `invariant_results` when using `invariant-conformance` check (operations with `x-invariant`).
Conformance evidence is fail-closed: `passed + failed` must equal `total`, `results.length` must equal `total`, and `results` status counts must match `passed`/`failed`.

### `artifacts/frontend/contract-proof.json`

Same schema as backend contract-proof.

### `artifacts/backend/resource-limits-report.json` (when contract has x-max-items / x-timeout-ms)

```json
{
  "contract_hash": "<sha256>",
  "results": [
    {
      "operation": "listUsers",
      "path": "/users",
      "constraint": "x-max-items",
      "limit": 100,
      "status": "pass",
      "evidence": "Response truncated at 100 items"
    }
  ],
  "generated_at": "2026-01-15T10:00:00Z"
}
```

### `artifacts/frontend/usage-report.json`

```json
{
  "contract_hash": "<sha256>",
  "operations_used": ["listUsers", "createUser"],
  "operations_available": ["listUsers", "createUser", "deleteUser"],
  "unknown_operations": [],
  "generated_at": "2026-01-15T10:00:00Z"
}
```

### `artifacts/smoke/smoke-report.json`

```json
{
  "contract_hash": "<sha256>",
  "critical_paths": [
    {
      "name": "User login",
      "status": "pass",
      "steps": [
        { "operation": "POST /auth/login", "status": "pass", "response_code": 200 },
        { "operation": "GET /me", "status": "pass", "response_code": 200 }
      ]
    }
  ],
  "generated_at": "2026-01-15T10:00:00Z"
}
```

### `artifacts/backend/migration-proof.json` (only when contract changes)

```json
{
  "previous_hash": "<old-sha256>",
  "new_hash": "<new-sha256>",
  "change_type": "additive",
  "migration_description": "Added GET /users/:id endpoint",
  "attested_by": "team-platform",
  "attested_at": "2026-01-15T10:00:00Z"
}
```

### `artifacts/backend/runtime-env-report.json` (for runtime-env check)

```json
{
  "container_image_digest": "sha256:abc123...",
  "os_architecture": "linux/amd64",
  "node_version": "22.1.0",
  "contract_hash": "<sha256>",
  "generated_at": "2026-01-15T10:00:00Z"
}
```

### `artifacts/backend/binary-attestation.json` (for attestation check)

```json
{
  "expected_binary_checksum": "sha256:def456...",
  "contract_hash": "<sha256>",
  "generated_at": "2026-01-15T10:00:00Z"
}
```

### `artifacts/backend/pbt-report.json` (for pbt-conformance check)

```json
{
  "contract_hash": "<sha256>",
  "total_scenarios": 1000,
  "operations_tested": ["listUsers", "createUser"],
  "invariants_checked": ["Math correctness", "ID immortality"],
  "results": [
    { "operation": "listUsers", "status": "pass" }
  ],
  "generated_at": "2026-02-27T22:45:00Z"
}
```

When `results` includes failures, each failed scenario must include a `seed` for deterministic reproduction.

## CI Integration

```yaml
# GitHub Actions example
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - run: npm run generate    # your code generation step
      - run: npm run test:conformance  # your conformance test step
      - run: npx workbook gate --phase ci
```

The gate exits with code 1 on RED, which fails the CI job. Use `--on-red <webhook_url>` to POST failure payload to a remediation endpoint (e.g. trigger rollback).

## Meta Endpoint Contract

The backend `meta_endpoint` (e.g. `/meta/contract`) must return a JSON object. All fields except `contract_hash` are optional but required when the corresponding check is enabled:

| Field | Type | Required when | Description |
|-------|------|----------------|-------------|
| `contract_hash` | string | always | SHA-256 hash of the contract used to build this service |
| `server_timestamp` | number | clock-skew check | Unix seconds (server time). Compared to RTT midpoint-compensated local time |
| `container_image_digest` | string | runtime-env check | Docker image digest (e.g. `sha256:abc123...`) |
| `os_architecture` | string | runtime-env check | Platform identifier (e.g. `linux/amd64`, `darwin/arm64`) |
| `binary_checksum` | string | attestation check | SHA-256 of the running binary (computed at startup) |

**Example response:**

```json
{
  "contract_hash": "sha256:a1b2c3d4e5f6...",
  "server_timestamp": 1730123456,
  "container_image_digest": "sha256:abc123...",
  "os_architecture": "linux/amd64",
  "binary_checksum": "sha256:def456..."
}
```

Include `CONTRACT_HASH` in log metadata to enable deep-linking when the gate returns RED.

## Post-Deploy Verification

```bash
# After deployment, verify hash alignment
workbook gate --phase postdeploy
```

This fetches the backend's `/meta/contract` endpoint and verifies the hash matches the repo's contract.

## JSON Output

All commands support `--json` for machine-readable output:

```bash
workbook status --json
workbook gate --phase ci --json
```

## Commands

| Command | Description |
|---|---|
| `workbook init` | Create `workbook.yaml` and `artifacts/` directories |
| `workbook status` | Show gate status for all phases (non-blocking) |
| `workbook gate --phase <phase>` | Run gate for a phase, exit non-zero on RED |
| `workbook gate -r <webhook>` | On RED, POST failure payload to webhook (remediation) |
| `workbook mock` | Start contract-based mock server (OpenAPI: Prism, GraphQL: yoga) |
| `workbook hash` | Print canonical contract SHA-256 hash (contract + refs) |
| `workbook baseline show` | Show `.workbook-previous-hash` baseline hash |
| `workbook baseline update` | Atomically update `.workbook-previous-hash` to current canonical hash |

## The No-Gray Rule

- If a check cannot run: **RED**
- If evidence is missing: **RED**
- If a surface exists but is undeclared: **RED**
- If an exception has no expiry or is expired: **RED**
- Zero checks configured for a phase: **RED**
- Empty results: **RED**

There is no UNKNOWN, WARN, SKIP, or GRAY state. The system is either proven correct (GREEN) or not (RED).
