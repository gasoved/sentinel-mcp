import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { createHttpTransportServer } from "../src/http.js";
import { createServer } from "../src/server.js";
import { createToolDependencies } from "./support.js";

function createBaseConfig(overrides: Record<string, unknown> = {}) {
  return {
    defaultTenantId: "default",
    transport: "http",
    provider: "circle",
    redisUrl: "redis://127.0.0.1:6379",
    controlPlaneDbPath: ":memory:",
    httpHost: "127.0.0.1",
    httpPort: 0,
    httpAuthMode: "disabled",
    httpBearerToken: undefined,
    hederaNetwork: "testnet",
    hederaOperatorId: "0.0.1",
    hederaOperatorKey: "key",
    hederaTopicId: "0.0.2",
    hederaMirrorNodeUrl: "https://mirror.test",
    circleApiKey: "circle-key",
    circleEnvironment: "sandbox",
    circleWalletId: "wallet-1",
    circleChain: "ETH",
    coinbaseApiKeyId: undefined,
    coinbaseApiKeySecret: undefined,
    coinbaseWalletSecret: undefined,
    coinbaseBasePath: undefined,
    coinbaseSourceAddress: undefined,
    coinbaseNetwork: "base-sepolia",
    coinbaseUsdcContractAddress: undefined,
    ...overrides
  } as const;
}

async function listen(
  server: { listen: (...args: unknown[]) => void; address: () => unknown }
): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.listen(0, "127.0.0.1", (error?: Error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });

  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("Expected HTTP server to listen on a TCP port.");
  }

  return address.port;
}

describe("HTTP transport integration", () => {
  const socketTestsEnabled = process.env.SENTINEL_ENABLE_SOCKET_TESTS === "1";
  const clients: Client[] = [];
  const transports: StreamableHTTPClientTransport[] = [];
  const handles: Array<{ close(): Promise<void> }> = [];

  afterEach(async () => {
    await Promise.allSettled(clients.map(async (client) => await client.close()));
    await Promise.allSettled(transports.map(async (transport) => await transport.close()));
    await Promise.allSettled(handles.map(async (handle) => await handle.close()));
    clients.length = 0;
    transports.length = 0;
    handles.length = 0;
  });

  it.runIf(socketTestsEnabled)(
    "serves real MCP traffic over Streamable HTTP with the SDK client",
    async () => {
      const { dependencies } = createToolDependencies();
      const handle = await createHttpTransportServer(
        () =>
        createServer(
          dependencies.guardrails,
          dependencies.publishToolEvent,
          dependencies.tenantResolver,
          dependencies.policyResolver,
          dependencies.treasuryProviders,
          dependencies.logger
        ),
      createBaseConfig()
    );
    handles.push(handle);

    const port = await listen(handle.server);
    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${port}/mcp`)
    );
    transports.push(transport);

    const client = new Client({
      name: "sentinel-http-test",
      version: "0.1.0"
    });
    clients.push(client);
    await client.connect(transport);

    const tools = await client.listTools();
    const result = await client.callTool({
      name: "guarded_transfer",
      arguments: {
        agent_id: "agent-http",
        destination_address: "0x1111111111111111111111111111111111111111",
        amount: 25,
        idempotency_key: "c51711a5-6ff3-48c3-a4d1-b9e3205b8c73"
      }
    });

    expect(tools.tools.map((tool) => tool.name)).toEqual([
      "guarded_transfer",
      "guarded_refund"
    ]);
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({
      status: "PENDING",
      tenant_id: "default",
      provider: "circle",
      hedera_sequence_number: "44"
    });
    },
    15_000
  );
});
