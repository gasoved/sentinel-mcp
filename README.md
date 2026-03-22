# Sentinel MCP

Sentinel MCP is a TypeScript MCP server that sits between an autonomous agent and Circle transaction execution. It exposes guarded financial tools, enforces Redis-backed non-bypassable guardrails, notarizes transaction intent hashes to Hedera Consensus Service, and provides a small diagnostics CLI.

## Features

- MCP tools:
  - `guarded_transfer`
  - `guarded_refund`
- Per-agent idempotency lock and cached response handling
- Redis sliding-window guardrails:
  - max `$500.00` per transaction
  - max `$2,000.00` per 24 hours
  - max `5` transactions per minute
- Hedera HCS notarization before provider execution
- Circle provider integration
- CLI diagnostics for budget status, budget reset, and Hedera mirror verification

## Requirements

- Node.js `>=22`
- Redis
- Hedera topic and operator credentials
- Circle API credentials and a funded source wallet

## Installation

```bash
npm install
```

## Configuration

Set these environment variables before running the MCP server or CLI:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `REDIS_URL` | No | `redis://127.0.0.1:6379` | Redis connection string used for idempotency, velocity windows, and audit metadata. |
| `HEDERA_NETWORK` | No | `testnet` | Hedera network. Supported values: `testnet`, `mainnet`. |
| `HEDERA_OPERATOR_ID` | Yes | None | Hedera operator account ID used for HCS submissions. |
| `HEDERA_OPERATOR_KEY` | Yes | None | Private key for the Hedera operator account. |
| `HEDERA_TOPIC_ID` | Yes | None | Hedera Consensus Service topic ID used for intent notarization. |
| `HEDERA_MIRROR_NODE_URL` | No | Network-specific public mirror node | Mirror node base URL used by the CLI verify command. |
| `CIRCLE_API_KEY` | Yes | None | Circle API key. |
| `CIRCLE_ENVIRONMENT` | No | `sandbox` | Circle environment. Supported values: `sandbox`, `production`. |
| `CIRCLE_WALLET_ID` | Yes | None | Source Circle wallet used for guarded transfers. |
| `CIRCLE_CHAIN` | No | `ETH` | Circle blockchain code for transfer destinations, for example `ETH`, `BASE`, `POLY`. |

Example:

```bash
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
```

CLI:

```bash
npm run cli -- status --agent-id agent-a
npm run cli -- reset-budget --agent-id agent-a
npm run cli -- verify 0.0.67890 42
```

## MCP Tool Contracts

### `guarded_transfer`

Moves funds from the configured Circle wallet to an external blockchain address.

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
  "provider_status": "pending",
  "provider_reference_id": "886f7d1f-8d14-4624-a6c2-f464d4d7a0a1",
  "idempotency_key": "8fc148c1-bfc9-4d4b-b38c-03d032521861",
  "hedera_consensus_timestamp": "2026-03-22T08:00:00.000Z",
  "hedera_sequence_number": "42"
}
```

### `guarded_refund`

Creates a guarded refund request using the provider reference supplied in `transfer_id`.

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
  "provider_status": "pending",
  "provider_reference_id": "e6e2e0eb-ec32-4638-a6d7-bd28d36edc14",
  "idempotency_key": "76337e50-d202-4ad8-a1b7-53e10bebe2cb",
  "hedera_consensus_timestamp": "2026-03-22T08:00:05.000Z",
  "hedera_sequence_number": "43"
}
```

### Error responses

Sentinel can return these structured tool errors:

- `IDEMPOTENCY_CONFLICT`
- `BUDGET_EXCEEDED`
- `RATE_LIMITED`
- `INVALID_DESTINATION`
- `PROVIDER_ERROR`
- `AUDIT_FAILURE`

Example:

```json
{
  "error": "BUDGET_EXCEEDED",
  "message": "Daily velocity limit exceeded.",
  "idempotency_key": "df400991-04c8-44ff-b637-37f0656f6e84",
  "retryable": false
}
```

## Guardrail Flow

For each successful request path, Sentinel executes the following sequence:

1. Validate the incoming MCP payload.
2. Check Redis for a cached response under the same `agent_id` and `idempotency_key`.
3. Acquire a Redis idempotency lock with a 24-hour TTL.
4. Enforce:
   - `$500` max per transaction
   - `$2,000` max per rolling 24 hours
   - `5` transactions per rolling minute
5. Build the canonical Hedera intent payload:
   - `agent_id`
   - `tool`
   - `amount`
   - `destination`
   - `idempotency_key`
   - `timestamp`
6. SHA-256 hash the canonical JSON payload.
7. Submit the hash to Hedera HCS.
8. Execute the provider action through Circle.
9. Cache the final structured response in Redis.

Duplicate requests with the same `agent_id` and `idempotency_key` return the cached response and do not hit Hedera or Circle again.

## Redis State Model

Sentinel stores state under per-agent keys:

- `sentinel:{agent_id}:idem:{idempotency_key}`
- `sentinel:{agent_id}:idem:resp:{idempotency_key}`
- `sentinel:{agent_id}:velocity:amount`
- `sentinel:{agent_id}:velocity:count`
- `sentinel:{agent_id}:audit:recent`

The guardrail checks are enforced atomically through a Redis Lua script.

## Hedera Audit Trail

Sentinel notarizes the SHA-256 hash of a canonical JSON payload shaped like:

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

The tool response includes:

- `hedera_consensus_timestamp`
- `hedera_sequence_number`

The CLI `verify` command queries the configured Hedera mirror node for a topic message by topic ID and sequence number.

## Circle Integration

Sentinel uses the Circle Node SDK:

- `guarded_transfer` calls `circle.transfers.createTransfer(...)`
- `guarded_refund` calls `circle.payments.refundPayment(...)`

The MCP `idempotency_key` is forwarded directly to Circle to preserve end-to-end idempotency.

## CLI Commands

### `sentinel status --agent-id <id>`

Returns JSON containing:

- `daily_spent`
- `daily_remaining`
- `transactions_last_minute`
- recent Hedera audit records for the agent

### `sentinel reset-budget --agent-id <id>`

Deletes the rolling budget keys for the target agent.

### `sentinel verify <topicId> <sequenceNumber>`

Queries the Hedera mirror node for the specified topic message.

## Project Structure

- `src/index.ts`: MCP bootstrap
- `src/cli.ts`: diagnostics CLI
- `src/server.ts`: MCP tool registration
- `src/tools.ts`: guarded operation orchestration
- `src/budget.ts`: Redis idempotency, rate limiting, and audit status store
- `src/hedera.ts`: Hedera hashing, submission, and mirror verification
- `src/circle.ts`: Circle provider adapter
- `test/tools.test.ts`: unit tests for guardrails, idempotency, and Hedera publishing
