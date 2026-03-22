# Sentinel MCP

Sentinel MCP is a TypeScript MCP server for guarded crypto treasury operations. It sits between an autonomous agent and a treasury provider, applies Redis-backed guardrails, notarizes every successful intent hash to Hedera Consensus Service, and exposes a CLI for both human diagnostics and direct MCP JSON-RPC debugging.

The runtime is tenant-aware, but single-tenant usage stays simple: if a request does not specify a tenant, Sentinel resolves it into the default tenant from configuration and keeps the original `.env`-driven setup path intact. Sentinel supports both `stdio` and Streamable HTTP transports: `stdio` remains available for local subprocess flows, while Streamable HTTP is the recommended remote transport.

## What It Does

- Exposes two MCP tools:
  - `guarded_transfer`
  - `guarded_refund`
- Enforces non-bypassable Redis guardrails:
  - idempotency lock and cached responses
  - `$500.00` max per transaction
  - `$2,000.00` max per rolling 24 hours
  - `5` transactions per rolling minute
- Hashes canonical intent payloads with SHA-256 and submits them to Hedera HCS before provider execution
- Supports multiple providers behind a normalized capability layer
- Supports both `stdio` and Streamable HTTP transports
- Ships a CLI for status, budget reset, Hedera verification, and direct MCP tool calls over stdio
- Enforces `100%` lines, branches, statements, and functions coverage for the `src/` runtime tree via Vitest

## Provider Model

Sentinel is capabilities-first. MCP tools stay generic and the active treasury backend is selected at startup.

Current providers:

- `circle`
  - supports `guarded_transfer`
  - supports `guarded_refund`
- `coinbase`
  - supports `guarded_transfer`
  - does not support `guarded_refund`

If a provider does not support a tool, Sentinel returns a structured `UNSUPPORTED_CAPABILITY` error instead of attempting to emulate behavior.

## Requirements

- Node.js `>=22`
- Redis
- Hedera topic and operator credentials
- Provider credentials:
  - Circle API key and wallet for `circle`
  - Coinbase CDP API key, wallet secret, source address, and USDC contract for `coinbase`

## Installation

```bash
npm install
cp .env.example .env
```

## Configuration

Shared configuration:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `SENTINEL_DEFAULT_TENANT_ID` | No | `default` | Implicit tenant used for local and single-tenant flows. |
| `SENTINEL_TRANSPORT` | No | `stdio` | Transport mode: `stdio` or `http`. |
| `SENTINEL_PROVIDER` | No | `circle` | Active provider. Supported values: `circle`, `coinbase`. |
| `REDIS_URL` | No | `redis://127.0.0.1:6379` | Redis connection string. |
| `SENTINEL_DB_PATH` | No | `.sentinel/control-plane.sqlite` | SQLite control-plane database path for tenants, policies, and provider bindings. |
| `SENTINEL_HTTP_HOST` | No | `127.0.0.1` | Host interface for Streamable HTTP mode. |
| `SENTINEL_HTTP_PORT` | No | `3000` | Port for Streamable HTTP mode. |
| `SENTINEL_HTTP_AUTH_MODE` | No | `disabled` | HTTP auth mode: `disabled` or `bearer`. |
| `SENTINEL_HTTP_BEARER_TOKEN` | When `SENTINEL_HTTP_AUTH_MODE=bearer` | None | Bearer token required by the HTTP transport. |
| `HEDERA_NETWORK` | No | `testnet` | Hedera network. |
| `HEDERA_OPERATOR_ID` | Yes | None | Hedera operator account ID. |
| `HEDERA_OPERATOR_KEY` | Yes | None | Hedera operator private key. |
| `HEDERA_TOPIC_ID` | Yes | None | Hedera HCS topic for audit hashes. |
| `HEDERA_MIRROR_NODE_URL` | No | Network default | Mirror node base URL for `sentinel verify`. |

Circle provider configuration:

| Variable | Required When | Default | Description |
| --- | --- | --- | --- |
| `CIRCLE_API_KEY` | `SENTINEL_PROVIDER=circle` | None | Circle API key. |
| `CIRCLE_ENVIRONMENT` | No | `sandbox` | Circle environment: `sandbox` or `production`. |
| `CIRCLE_WALLET_ID` | `SENTINEL_PROVIDER=circle` | None | Source Circle wallet ID. |
| `CIRCLE_CHAIN` | No | `ETH` | Circle blockchain code, for example `ETH`, `BASE`, `POLY`. |

Coinbase provider configuration:

| Variable | Required When | Default | Description |
| --- | --- | --- | --- |
| `COINBASE_API_KEY_ID` | `SENTINEL_PROVIDER=coinbase` | None | Coinbase CDP API key ID. |
| `COINBASE_API_KEY_SECRET` | `SENTINEL_PROVIDER=coinbase` | None | Coinbase CDP API key secret. |
| `COINBASE_WALLET_SECRET` | `SENTINEL_PROVIDER=coinbase` | None | Coinbase wallet secret used for signed writes. |
| `COINBASE_BASE_PATH` | No | CDP default | Override for the Coinbase CDP API base URL. |
| `COINBASE_SOURCE_ADDRESS` | `SENTINEL_PROVIDER=coinbase` | None | EVM account address that submits transfers. |
| `COINBASE_NETWORK` | No | `base-sepolia` | Coinbase EVM network. Supported values: `base`, `base-sepolia`, `ethereum`, `ethereum-sepolia`, `avalanche`, `polygon`, `optimism`, `arbitrum`. |
| `COINBASE_USDC_CONTRACT_ADDRESS` | `SENTINEL_PROVIDER=coinbase` | None | ERC-20 contract address used for USDC transfers. |

## Quick Start

Circle:

```bash
export SENTINEL_PROVIDER=circle
export SENTINEL_DEFAULT_TENANT_ID=default
export REDIS_URL=redis://127.0.0.1:6379
export SENTINEL_DB_PATH=.sentinel/control-plane.sqlite
export HEDERA_NETWORK=testnet
export HEDERA_OPERATOR_ID=0.0.12345
export HEDERA_OPERATOR_KEY=302e020100300506032b657004220420...
export HEDERA_TOPIC_ID=0.0.67890
export CIRCLE_API_KEY=YOUR_CIRCLE_API_KEY
export CIRCLE_ENVIRONMENT=sandbox
export CIRCLE_WALLET_ID=1008946325
export CIRCLE_CHAIN=ETH
```

Coinbase:

```bash
export SENTINEL_PROVIDER=coinbase
export SENTINEL_DEFAULT_TENANT_ID=default
export REDIS_URL=redis://127.0.0.1:6379
export SENTINEL_DB_PATH=.sentinel/control-plane.sqlite
export HEDERA_NETWORK=testnet
export HEDERA_OPERATOR_ID=0.0.12345
export HEDERA_OPERATOR_KEY=302e020100300506032b657004220420...
export HEDERA_TOPIC_ID=0.0.67890
export COINBASE_API_KEY_ID=YOUR_CDP_API_KEY_ID
export COINBASE_API_KEY_SECRET=YOUR_CDP_API_KEY_SECRET
export COINBASE_WALLET_SECRET=YOUR_CDP_WALLET_SECRET
export COINBASE_SOURCE_ADDRESS=0x1111111111111111111111111111111111111111
export COINBASE_NETWORK=base-sepolia
export COINBASE_USDC_CONTRACT_ADDRESS=0x2222222222222222222222222222222222222222
```

## Running

Development:

```bash
npm run dev
```

Development over Streamable HTTP:

```bash
SENTINEL_TRANSPORT=http npm run dev
```

Production build:

```bash
npm run build
npm start
```

Tests:

```bash
npm test
npm run test:coverage
```

When `SENTINEL_TRANSPORT=http`, Sentinel exposes:

- MCP endpoint: `http://127.0.0.1:3000/mcp`
- Health endpoint: `http://127.0.0.1:3000/health`

CLI:

```bash
npm run cli -- status --agent-id agent-a
npm run cli -- status --tenant-id default --agent-id agent-a
npm run cli -- reset-budget --agent-id agent-a
npm run cli -- verify 0.0.67890 42
npm run cli -- ping
npm run cli -- tools
npm run cli -- call guarded_transfer --input '{"agent_id":"agent-a","destination_address":"0x1111111111111111111111111111111111111111","amount":25.5,"idempotency_key":"8fc148c1-bfc9-4d4b-b38c-03d032521861"}'
npm run cli -- tenant:list
npm run cli -- tenant:create treasury-eu --name "Treasury EU"
npm run cli -- tenant:set-policy treasury-eu --input '{"maxPerDay":1500,"allowedProviders":["circle"],"approvalThreshold":250}'
npm run cli -- tenant:bind-provider treasury-eu --provider circle --input '{"circleEnvironment":"sandbox","circleChain":"ETH"}'
```

## Docker Compose

Local containerized workflow:

```bash
cp .env.example .env
docker compose up --build
```

Recommended `.env` values for the Compose stack:

```bash
SENTINEL_TRANSPORT=http
SENTINEL_HTTP_HOST=0.0.0.0
SENTINEL_HTTP_PORT=3000
REDIS_URL=redis://redis:6379
```

The containerized app is then available at:

- `http://127.0.0.1:3000/mcp`
- `http://127.0.0.1:3000/health`

Notes:

- Compose is intended for local/dev and small internal deployments.
- The Compose app service uses Streamable HTTP.
- Native local `stdio` usage remains available outside Compose.
- Redis runs as a sidecar service and the SQLite control-plane database is persisted under `./.sentinel/`.

## MCP Tool Contracts

### `guarded_transfer`

Input:

```json
{
  "tenant_id": "default",
  "agent_id": "agent-a",
  "destination_address": "0x1111111111111111111111111111111111111111",
  "amount": 25.5,
  "idempotency_key": "8fc148c1-bfc9-4d4b-b38c-03d032521861",
  "memo": "invoice-42"
}
```

Successful response:

```json
{
  "status": "PENDING",
  "tenant_id": "default",
  "provider": "circle",
  "provider_status": "pending",
  "provider_reference_id": "886f7d1f-8d14-4624-a6c2-f464d4d7a0a1",
  "idempotency_key": "8fc148c1-bfc9-4d4b-b38c-03d032521861",
  "hedera_consensus_timestamp": "2026-03-22T08:00:00.000Z",
  "hedera_sequence_number": "42",
  "provider_metadata": {
    "chain": "ETH",
    "source_wallet_id": "1008946325"
  }
}
```

### `guarded_refund`

Input:

```json
{
  "tenant_id": "default",
  "agent_id": "agent-a",
  "transfer_id": "886f7d1f-8d14-4624-a6c2-f464d4d7a0a1",
  "amount": 10,
  "idempotency_key": "76337e50-d202-4ad8-a1b7-53e10bebe2cb",
  "reason": "requested_by_customer"
}
```

Successful response:

```json
{
  "status": "PENDING",
  "tenant_id": "default",
  "provider": "circle",
  "provider_status": "pending",
  "provider_reference_id": "e6e2e0eb-ec32-4638-a6d7-bd28d36edc14",
  "idempotency_key": "76337e50-d202-4ad8-a1b7-53e10bebe2cb",
  "hedera_consensus_timestamp": "2026-03-22T08:00:05.000Z",
  "hedera_sequence_number": "43",
  "provider_metadata": {
    "payment_id": "886f7d1f-8d14-4624-a6c2-f464d4d7a0a1"
  }
}
```

### Structured Errors

Sentinel can return:

- `IDEMPOTENCY_CONFLICT`
- `BUDGET_EXCEEDED`
- `RATE_LIMITED`
- `POLICY_VIOLATION`
- `APPROVAL_REQUIRED`
- `INVALID_REQUEST`
- `INVALID_DESTINATION`
- `PROVIDER_ERROR`
- `AUDIT_FAILURE`
- `UNSUPPORTED_CAPABILITY`

Example:

```json
{
  "error": "UNSUPPORTED_CAPABILITY",
  "message": "Provider \"coinbase\" does not support guarded refunds.",
  "idempotency_key": "76337e50-d202-4ad8-a1b7-53e10bebe2cb",
  "retryable": false
}
```

## Guardrail Flow

For each guarded request, Sentinel applies this order:

1. Validate the MCP input schema.
2. Resolve the tenant and active provider binding.
3. Enforce tenant policy:
   - reject with `POLICY_VIOLATION` if the resolved provider is not in `allowedProviders`
   - reject with `APPROVAL_REQUIRED` if `amount` exceeds `approvalThreshold`
4. Enforce provider capability support for the requested tool.
5. Acquire the Redis idempotency lock and evaluate velocity/budget guardrails.
6. Publish the canonical intent hash to Hedera HCS.
7. Execute the provider operation.
8. Cache the final response under the idempotency key.

`POLICY_VIOLATION` and `APPROVAL_REQUIRED` are side-effect free outcomes: Sentinel does not touch Redis counters, publish to Hedera, or call the provider when those policy checks fail.

Duplicate requests with the same `tenant_id`, `agent_id`, and `idempotency_key` return the cached response and do not hit Hedera or the provider again.

## Redis State Model

Sentinel stores state under per-tenant and per-agent keys:

- `sentinel:{tenant_id}:{agent_id}:idem:{idempotency_key}`
- `sentinel:{tenant_id}:{agent_id}:idem:resp:{idempotency_key}`
- `sentinel:{tenant_id}:{agent_id}:velocity:amount`
- `sentinel:{tenant_id}:{agent_id}:velocity:count`
- `sentinel:{tenant_id}:{agent_id}:audit:recent`

## Hedera Audit Trail

Successful requests submit the SHA-256 hash of a canonical JSON payload shaped like:

```json
{
  "tenant_id": "default",
  "agent_id": "agent-a",
  "tool": "guarded_transfer",
  "amount": 25.5,
  "destination": "0x1111111111111111111111111111111111111111",
  "idempotency_key": "8fc148c1-bfc9-4d4b-b38c-03d032521861",
  "timestamp": "2026-03-22T08:00:00.000Z"
}
```

Every successful tool response includes:

- `hedera_consensus_timestamp`
- `hedera_sequence_number`

## Tenant Model

- Sentinel auto-seeds the default tenant into the local SQLite control-plane database.
- Existing single-tenant `.env` setups continue to work unchanged through `SENTINEL_DEFAULT_TENANT_ID=default`.
- Tenant policies and provider bindings are managed through the CLI:
  - `tenant:list`
  - `tenant:create`
  - `tenant:show`
  - `tenant:set-policy`
  - `tenant:bind-provider`
- Non-default tenant secrets can be supplied with env prefixes like `SENTINEL_TENANT_TENANT_A_*`.

## Provider Notes

Circle:

- `guarded_transfer` calls `circle.transfers.createTransfer(...)`
- `guarded_refund` calls `circle.payments.refundPayment(...)`

Coinbase:

- `guarded_transfer` uses Coinbase CDP EVM transaction sending and encodes an ERC-20 `transfer(...)` call against the configured USDC contract
- `guarded_refund` is intentionally unsupported today

## CLI Commands

- `sentinel status --agent-id <id>`
  - prints `daily_spent`, `daily_remaining`, `transactions_last_minute`, and recent Hedera audit entries
- `sentinel status --tenant-id <tenant> --agent-id <id>`
  - prints the same status for a specific tenant/agent pair
- `sentinel reset-budget --agent-id <id>`
  - deletes the rolling amount and rate windows for the agent
- `sentinel tenant:list`
  - lists configured tenants from the control-plane store
- `sentinel tenant:create <tenantId> [--name <displayName>]`
  - creates or updates a tenant record
- `sentinel tenant:show <tenantId>`
  - shows the tenant policy and provider binding
- `sentinel tenant:set-policy <tenantId> [--input <json> | --input-file <path>]`
  - stores a tenant policy override
- `sentinel tenant:bind-provider <tenantId> --provider <provider> [--input <json> | --input-file <path>]`
  - stores a tenant provider binding using non-secret config
- `sentinel verify <topicId> <sequenceNumber>`
  - fetches a Hedera mirror node topic message by topic and sequence number
- `sentinel ping`
  - opens an MCP stdio session and executes the JSON-RPC ping handshake against the server
- `sentinel tools`
  - opens an MCP stdio session and lists the tools exposed by the server over JSON-RPC
- `sentinel call <toolName> [--input <json> | --input-file <path>]`
  - opens an MCP stdio session and invokes the exact MCP tool method an agent would call
- Global MCP debug flags:
  - `--server-command <command>`
  - `--server-arg <arg>`
  - `--server-cwd <cwd>`
  - use these to point the CLI at a custom server process instead of the default local `dist/index.js` or `src/index.ts`

## Project Structure

- `src/index.ts`: MCP bootstrap
- `src/cli.ts`: diagnostics CLI
- `src/server.ts`: MCP tool registration
- `src/tools.ts`: guarded operation orchestration
- `src/provider.ts`: normalized provider contract
- `src/circle.ts`: Circle adapter
- `src/coinbase.ts`: Coinbase CDP adapter
- `src/budget.ts`: Redis idempotency, rate limiting, and audit status store
- `src/hedera.ts`: Hedera hashing, submission, and mirror verification
