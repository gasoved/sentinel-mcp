# Sentinel MCP

TypeScript MCP proxy server with two guarded payment tools:

- `guarded_transfer`
- `guarded_refund`

Both tools currently log the incoming request and return:

```json
{ "status": "PENDING" }
```

## Scripts

- `npm run dev`
- `npm run build`
- `npm test`
