# Deployment

Sentinel supports two MCP transports:

- `stdio` for local subprocess integrations and local debugging
- Streamable HTTP for remote access, Docker Compose, and shared deployments

## Local Native

Default local usage keeps the current low-friction path:

```bash
npm install
cp .env.example .env
npm run dev
```

This starts Sentinel with `stdio` transport unless `SENTINEL_TRANSPORT=http` is set.

Useful local commands:

```bash
npm run cli -- ping
npm run cli -- tools
npm run cli -- call guarded_transfer --input '{"agent_id":"agent-a","destination_address":"0x1111111111111111111111111111111111111111","amount":25.5,"idempotency_key":"8fc148c1-bfc9-4d4b-b38c-03d032521861"}'
```

## Streamable HTTP

Enable the remote transport with:

```bash
SENTINEL_TRANSPORT=http npm run dev
```

Relevant configuration:

- `SENTINEL_HTTP_HOST`, default `127.0.0.1`
- `SENTINEL_HTTP_PORT`, default `3000`
- `SENTINEL_HTTP_AUTH_MODE`, `disabled` or `bearer`
- `SENTINEL_HTTP_BEARER_TOKEN`, required when bearer auth is enabled

When HTTP mode is active, Sentinel exposes:

- MCP endpoint: `http://127.0.0.1:3000/mcp`
- Health endpoint: `http://127.0.0.1:3000/health`

## Docker Compose

Compose is the supported local container workflow:

```bash
cp .env.example .env
docker compose up --build
```

Recommended `.env` values for Compose:

```bash
SENTINEL_TRANSPORT=http
SENTINEL_HTTP_HOST=0.0.0.0
SENTINEL_HTTP_PORT=3000
REDIS_URL=redis://redis:6379
```

Compose services:

- `app`: Sentinel runtime over Streamable HTTP
- `redis`: Redis sidecar for guardrails and cached responses

The SQLite control-plane database is persisted under `./.sentinel/`.

CLI debugging against the containerized app can still be done through:

```bash
docker compose exec app npm run cli -- ping
```

## Shared And Multi-Tenant Direction

Sentinel is multi-tenant aware, but Compose is not the final multi-tenant ops model.

For a serious shared deployment, plan for:

- managed Redis
- durable database management for the control-plane store
- secret management for tenant-specific provider and Hedera credentials
- authenticated HTTP access
- external process management for the API runtime and any future background workers

Current HTTP support is the right transport base for that direction, but Compose should be treated as local/dev and small internal deployment tooling.
