# Sentinel MCP

Sentinel MCP is a TypeScript MCP server for guarded crypto treasury operations. It sits between an autonomous agent and a treasury provider, applies Redis-backed guardrails, notarizes every successful intent hash to Hedera Consensus Service, and exposes a CLI for both human diagnostics and direct MCP JSON-RPC debugging.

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
- Ships a CLI for status, budget reset, Hedera verification, and direct MCP tool calls over stdio
- Enforces `100%` coverage for the `src/` runtime tree via Vitest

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
| `SENTINEL_PROVIDER` | No | `circle` | Active provider. Supported values: `circle`, `coinbase`. |
| `REDIS_URL` | No | `redis://127.0.0.1:6379` | Redis connection string. |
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
export REDIS_URL=redis://127.0.0.1:6379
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
export REDIS_URL=redis://127.0.0.1:6379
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

CLI:

```bash
npm run cli -- status --agent-id agent-a
npm run cli -- reset-budget --agent-id agent-a
npm run cli -- verify 0.0.67890 42
npm run cli -- ping
npm run cli -- tools
npm run cli -- call guarded_transfer --input '{"agent_id":"agent-a","destination_address":"0x1111111111111111111111111111111111111111","amount":25.5,"idempotency_key":"8fc148c1-bfc9-4d4b-b38c-03d032521861"}'
```

## MCP Tool Contracts

### `guarded_transfer`

Input:

```json
{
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

1. Validate the MCP payload.
2. Return a cached response immediately when `agent_id` and `idempotency_key` match a prior completed request.
3. Acquire a Redis idempotency lock with a 24-hour TTL.
4. Enforce the rolling amount and rate limits with a Redis Lua script.
5. Build the canonical Hedera payload:
   - `agent_id`
   - `tool`
   - `amount`
   - `destination`
   - `idempotency_key`
   - `timestamp`
6. SHA-256 hash that payload and submit the hash to Hedera HCS.
7. Execute the active provider action.
8. Cache the final structured response in Redis.

Duplicate requests with the same `agent_id` and `idempotency_key` return the cached response and do not hit Hedera or the provider again.

## Redis State Model

Sentinel stores state under per-agent keys:

- `sentinel:{agent_id}:idem:{idempotency_key}`
- `sentinel:{agent_id}:idem:resp:{idempotency_key}`
- `sentinel:{agent_id}:velocity:amount`
- `sentinel:{agent_id}:velocity:count`
- `sentinel:{agent_id}:audit:recent`

## Hedera Audit Trail

Successful requests submit the SHA-256 hash of a canonical JSON payload shaped like:

```json
{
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
- `sentinel reset-budget --agent-id <id>`
  - deletes the rolling amount and rate windows for the agent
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
