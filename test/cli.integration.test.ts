import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";

import { createCli } from "../src/cli.js";

function createBaseConfig(overrides: Record<string, unknown> = {}) {
  return {
    defaultTenantId: "default",
    transport: "stdio",
    provider: "circle",
    redisUrl: "redis://127.0.0.1:6379",
    controlPlaneDbPath: ":memory:",
    httpHost: "127.0.0.1",
    httpPort: 3000,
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

describe("CLI MCP integration", () => {
  const stdioIntegrationEnabled =
    process.env.SENTINEL_ENABLE_STDIO_INTEGRATION_TESTS === "1";
  const originalLog = console.log;

  beforeEach(() => {
    console.log = vi.fn();
  });

  afterEach(() => {
    console.log = originalLog;
    vi.restoreAllMocks();
  });

  it.runIf(stdioIntegrationEnabled)(
    "runs ping and call through a real stdio MCP session",
    async () => {
    const cli = createCli(
      createBaseConfig(),
      {
        getStatus: vi.fn(),
        resetBudget: vi.fn()
      } as never,
      {
        listTenants: vi.fn(),
        getTenant: vi.fn(),
        ensureTenant: vi.fn(),
        setPolicy: vi.fn(),
        bindProvider: vi.fn()
      } as never
    );
    const fixturePath = join(process.cwd(), "test/fixtures/stdio-sentinel-server.mjs");

    await cli.parseAsync([
      "node",
      "sentinel",
      "--server-command",
      process.execPath,
      "--server-arg",
      fixturePath,
      "ping"
    ]);

    await cli.parseAsync([
      "node",
      "sentinel",
      "--server-command",
      process.execPath,
      "--server-arg",
      fixturePath,
      "call",
      "guarded_transfer",
      "--input",
      "{\"agent_id\":\"agent-cli\",\"destination_address\":\"0x1111111111111111111111111111111111111111\",\"amount\":25,\"idempotency_key\":\"c4dc2f76-7f66-452f-bd3d-c34556d29517\"}"
    ]);

    expect(console.log).toHaveBeenCalledTimes(2);

    const pingOutput = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0]));
    const callOutput = JSON.parse(String(vi.mocked(console.log).mock.calls[1]?.[0]));

    expect(pingOutput).toEqual({});
    expect(callOutput).toMatchObject({
      isError: false,
      structuredContent: {
        status: "PENDING",
        tenant_id: "default",
        provider: "circle"
      }
    });
    },
    15_000
  );
});
