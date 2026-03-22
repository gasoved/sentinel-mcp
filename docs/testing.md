# Testing

Sentinel uses Vitest and enforces `100%` coverage for the `src/` runtime tree across lines, branches, statements, and functions.

## Test Layers

- unit tests for guardrails, policy, provider configuration, tenant control-plane behavior, and tool orchestration
- transport integration tests for real Streamable HTTP startup and request handling
- CLI integration tests for real stdio MCP handshake and tool invocation

Primary commands:

```bash
npm test
npm run test:coverage
npm run build
```

## What Is Real Versus Mocked

The suite mixes narrow unit tests and higher-confidence integration tests on purpose.

Exercised for real:

- MCP stdio handshake in the CLI integration path
- Streamable HTTP server startup and client transport flow
- runtime bootstrapping and tool registration

Mocked or stubbed where appropriate:

- Circle and Coinbase provider APIs
- Hedera submit and mirror-node calls
- Redis clients in unit tests that target guardrail behavior directly

This keeps the suite deterministic while still proving the transport layers work end to end.

## Coverage Expectation

Coverage is intended to be a hard quality gate, not a best-effort metric. If a new branch, fallback, or error path is added in `src/`, the tests should cover it before the change is considered complete.
