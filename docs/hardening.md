# Hardening Notes

These are current engineering observations and hardening opportunities, not known correctness bugs.

## Shared Deployment Hardening

### Streamable HTTP orphan sessions

Current behavior:

- HTTP MCP sessions are cleaned up when the transport close handler fires.
- If a client creates a session but never completes the expected stream lifecycle, that session can remain in the in-memory transport map until process restart.

Why it matters:

- This is mostly irrelevant for local use and short-lived dev sessions.
- In a long-running shared deployment, orphaned sessions can accumulate and waste memory.

Recommended fix:

- Add TTL-based session eviction or periodic reap logic for inactive HTTP sessions.
- Keep the current close-handler cleanup as the primary fast path.

## Control-Plane Scalability

### Synchronous SQLite behind an async interface

Current behavior:

- `SqliteControlPlaneStore` presents an async interface, but its implementation uses Node's synchronous SQLite APIs.

Why it matters:

- This is a reasonable tradeoff for local development, tests, and small deployments.
- Under higher concurrency, synchronous DB calls can block the event loop and become a throughput bottleneck.

Recommended fix:

- Keep the current implementation for local and low-scale usage.
- For higher-concurrency deployments, move the control plane to a non-blocking or externally managed database layer behind the same store interface.

## Policy Semantics Notes

### `approvalThreshold` null override behavior

Current behavior:

- Policy merging uses nullish coalescing.
- If a base policy ever defines a non-null `approvalThreshold`, an override that sets it to `null` would fall back to the base value instead of explicitly clearing it.

Why it matters:

- Today this is not a behavioral bug because the default base policy already uses `approvalThreshold: null`.
- It becomes relevant only if Sentinel later introduces a non-null base approval threshold and still wants tenants to be able to disable it explicitly.

Recommended fix:

- If the default policy ever changes to a non-null threshold, treat `null` as an intentional override value rather than "use base policy."
- Document that semantics explicitly when making that change.
