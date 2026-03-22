# Sentinel MCP

TypeScript MCP proxy server with two guarded payment tools:

- `guarded_transfer`
- `guarded_refund`

Each successful tool call:

1. Validates the request payload.
2. Atomically checks and increments a Redis-backed daily budget.
3. Hashes a Hedera event payload with SHA-256.
4. Submits that hash to a Hedera Consensus Service topic.
5. Returns `PENDING` with the Hedera topic sequence number.

If the daily budget would exceed `$100`, the tool returns `BUDGET_EXCEEDED` and does not publish to Hedera.

## Requirements

- Node.js `>=22`
- A reachable Redis instance
- Hedera credentials and an existing HCS topic

## Installation

```bash
npm install
```

## Configuration

Set these environment variables before starting the server:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `REDIS_URL` | No | `redis://127.0.0.1:6379` | Redis connection string used for budget tracking. |
| `HEDERA_NETWORK` | No | `testnet` | Hedera network. Supported values in code are `testnet` and `mainnet`. |
| `HEDERA_OPERATOR_ID` | Yes | None | Hedera operator account ID used to submit HCS messages. |
| `HEDERA_OPERATOR_KEY` | Yes | None | Private key for the configured Hedera operator. |
| `HEDERA_TOPIC_ID` | Yes | None | Target Hedera Consensus Service topic ID. |

Example:

```bash
export REDIS_URL=redis://127.0.0.1:6379
export HEDERA_NETWORK=testnet
export HEDERA_OPERATOR_ID=0.0.12345
export HEDERA_OPERATOR_KEY=302e020100300506032b657004220420...
export HEDERA_TOPIC_ID=0.0.67890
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

## Tool Behavior

### `guarded_transfer`

Input:

```json
{
  "requestId": "req_123",
  "amount": 25,
  "currency": "USD",
  "sourceAccountId": "acct_src",
  "destinationAccountId": "acct_dest",
  "memo": "optional note"
}
```

Successful response:

```json
{
  "status": "PENDING",
  "hederaSequenceNumber": "42"
}
```

Budget exceeded response:

```json
{
  "error": "BUDGET_EXCEEDED"
}
```

### `guarded_refund`

Input:

```json
{
  "requestId": "req_456",
  "transferId": "tr_123",
  "amount": 10,
  "currency": "USD",
  "reason": "optional reason"
}
```

Successful response:

```json
{
  "status": "PENDING",
  "hederaSequenceNumber": "43"
}
```

Budget exceeded response:

```json
{
  "error": "BUDGET_EXCEEDED"
}
```

## Budget Enforcement

- Redis key: `agent:budget:daily`
- Daily limit: `$100`
- Budget checks are done with a Lua script through Redis `EVAL`
- The check and increment are atomic
- If a request would push the total above `100`, it is rejected with `BUDGET_EXCEEDED`

The current implementation does not reset the key automatically. Budget reset or key expiration policy is not implemented yet.

## Hedera HCS Logging

For every successful tool invocation, the server creates this JSON object:

```json
{
  "toolName": "guarded_transfer",
  "amount": 25,
  "requestId": "req_123"
}
```

That JSON payload is SHA-256 hashed, and the resulting hex digest is submitted as the HCS message payload. The returned Hedera topic sequence number is included in the MCP tool response as `hederaSequenceNumber`.

If Hedera returns a receipt without a sequence number, the server throws an error and the tool call fails.

## Project Structure

- `src/index.ts`: server bootstrap, Redis connection, Hedera client initialization
- `src/server.ts`: MCP server registration and tool response formatting
- `src/tools.ts`: guarded tool handlers
- `src/budget.ts`: Redis Lua-script budget checker
- `src/hedera.ts`: Hedera hashing and HCS submission logic
- `test/tools.test.ts`: unit tests for handler behavior, budget threshold logic, and Hedera payload hashing

## Current Status

- Tool operations are still proxy placeholders and return `PENDING`
- There is no downstream transfer or refund execution yet
- Redis budget tracking is implemented
- Hedera HCS submission is implemented
