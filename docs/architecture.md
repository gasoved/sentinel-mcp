# Architecture

Sentinel is a guarded control plane for crypto treasury operations exposed over MCP. It accepts tool calls from an agent or human-operated CLI, applies tenant-aware policy and Redis guardrails, notarizes successful intents to Hedera HCS, and then dispatches the operation to the configured provider.

## System Overview

```mermaid
flowchart LR
    Agent["Agent / MCP Client"]
    CLI["Sentinel CLI"]
    Stdio["stdio transport"]
    HTTP["Streamable HTTP transport"]
    Runtime["Sentinel runtime"]
    Policy["Tenant resolver + policy engine"]
    Redis["Redis guardrails"]
    Control["SQLite control plane"]
    Hedera["Hedera HCS"]
    Circle["Circle provider"]
    Coinbase["Coinbase provider"]

    Agent --> Stdio
    Agent --> HTTP
    CLI --> Stdio
    Stdio --> Runtime
    HTTP --> Runtime
    Runtime --> Policy
    Runtime --> Redis
    Runtime --> Control
    Runtime --> Hedera
    Runtime --> Circle
    Runtime --> Coinbase
```

## Request Lifecycle

Sentinel handles guarded requests in a fixed order so policy denials and duplicate suppression happen before any irreversible side effect.

1. Validate the MCP tool input.
2. Resolve the tenant and the active provider binding.
3. Enforce tenant policy:
   - reject with `POLICY_VIOLATION` if the provider is not allowlisted
   - reject with `APPROVAL_REQUIRED` if `amount` exceeds `approvalThreshold`
4. Enforce provider capability support.
5. Acquire the Redis idempotency lock and evaluate rate and budget limits.
6. Hash the canonical intent payload and submit it to Hedera HCS.
7. Execute the provider operation.
8. Cache the final response under the idempotency key.

`POLICY_VIOLATION`, `APPROVAL_REQUIRED`, and `UNSUPPORTED_CAPABILITY` are side-effect free outcomes. Sentinel does not mutate Redis counters, publish to Hedera, or call the provider for those failures.

Duplicate requests with the same `tenant_id`, `agent_id`, and `idempotency_key` return the cached response rather than creating a new provider side effect.

## `guarded_transfer` Sequence

```mermaid
sequenceDiagram
    participant C as MCP client
    participant S as Sentinel
    participant T as Tenant/policy
    participant R as Redis
    participant H as Hedera HCS
    participant P as Provider

    C->>S: guarded_transfer(input)
    S->>S: Validate schema
    S->>T: Resolve tenant + provider + policy
    T-->>S: Context + policy
    S->>S: Enforce allowlist / approval threshold
    S->>S: Enforce provider capability
    S->>R: Idempotency + velocity checks
    R-->>S: Allowed or cached response
    S->>H: Submit SHA-256 intent hash
    H-->>S: consensus timestamp + sequence
    S->>P: Execute transfer
    P-->>S: Provider reference + status
    S->>R: Cache final response
    S-->>C: MCP structured result
```

Early exits:

- `POLICY_VIOLATION`: resolved provider is not allowed for the tenant.
- `APPROVAL_REQUIRED`: request exceeds the tenant approval threshold.
- `UNSUPPORTED_CAPABILITY`: provider is valid but does not support the requested tool.
- duplicate idempotency replay: Sentinel returns the cached prior result without publishing to Hedera or hitting the provider again.

## State And Boundaries

Redis is used for operational state only:

- idempotency locks
- cached responses
- rolling 24-hour spend windows
- rolling 1-minute transaction count windows
- recent audit references for CLI status

SQLite is the control-plane store:

- tenants
- tenant policy overrides
- tenant provider bindings

Trust boundaries:

- transport is untrusted input
- tenant and policy resolution gate which provider may be used
- Hedera publish is the first external side effect for successful requests
- provider execution happens only after policy and Redis guardrails pass
