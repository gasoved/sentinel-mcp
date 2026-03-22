import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Timestamp, TopicMessageSubmitTransaction } from "@hashgraph/sdk";

import {
  createCli,
  createMcpClientSession,
  getDefaultMcpServerParameters,
  parseJsonInput
} from "../src/cli.js";
import { consoleLogger } from "../src/logger.js";
import { createServer } from "../src/server.js";
import { createToolDependencies } from "./support.js";

describe("server, cli, logger, and runtime helpers", () => {
  const originalLog = console.log;
  const originalError = console.error;

  beforeEach(() => {
    console.log = vi.fn();
    console.error = vi.fn();
  });

  function createControlPlaneStub() {
    return {
      listTenants: vi.fn().mockResolvedValue([]),
      getTenant: vi.fn().mockResolvedValue(null),
      ensureTenant: vi.fn().mockResolvedValue(undefined),
      setPolicy: vi.fn().mockResolvedValue(undefined),
      bindProvider: vi.fn().mockResolvedValue(undefined)
    };
  }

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

  afterEach(() => {
    console.log = originalLog;
    console.error = originalError;
    vi.restoreAllMocks();
    vi.resetModules();
    vi.unmock("../src/index.js");
    vi.unmock("../src/hedera.js");
    vi.unmock("../src/providers.js");
    vi.unmock("../src/policy.js");
    vi.unmock("../src/tenant.js");
    vi.unmock("../src/http.js");
  });

  it("registers both MCP tools and returns structured results", async () => {
    const registerTool = vi.spyOn(McpServer.prototype, "registerTool");
    const { dependencies } = createToolDependencies();

    createServer(
      dependencies.guardrails,
      dependencies.publishToolEvent,
      dependencies.tenantResolver,
      dependencies.policyResolver,
      dependencies.treasuryProviders,
      dependencies.logger
    );

    expect(registerTool).toHaveBeenCalledTimes(2);
    const transferHandler = registerTool.mock.calls[0]?.[2];
    const refundHandler = registerTool.mock.calls[1]?.[2];

    const transferResult = await transferHandler?.({
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861"
    });
    const invalidRefundResult = await refundHandler?.({
      agent_id: "agent-a",
      transfer_id: "",
      amount: 25,
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861"
    });
    const invalidTransferResult = await transferHandler?.({
      agent_id: "agent-a",
      destination_address: "invalid",
      amount: 25,
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861"
    });
    const validRefundResult = await refundHandler?.({
      agent_id: "agent-a",
      transfer_id: "payment_1",
      amount: 25,
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861"
    });

    expect(transferResult).toMatchObject({
      isError: false,
      structuredContent: {
        status: "PENDING",
        provider: "circle"
      }
    });
    expect(invalidRefundResult).toMatchObject({
      isError: true,
      structuredContent: {
        error: "INVALID_REQUEST"
      }
    });
    expect(invalidTransferResult).toMatchObject({
      isError: true,
      structuredContent: {
        error: "INVALID_DESTINATION"
      }
    });
    expect(validRefundResult).toMatchObject({
      isError: false,
      structuredContent: {
        status: "PENDING",
        provider: "circle"
      }
    });
  });

  it("builds CLI commands for status, reset-budget, verify, ping, tools, and call", async () => {
    const guardrails = {
      getStatus: vi.fn().mockResolvedValue({ ok: true }),
      resetBudget: vi.fn().mockResolvedValue(undefined)
    };
    const verifyMessage = vi.fn().mockResolvedValue({ verified: true });
    const createClient = vi.fn().mockResolvedValue({
      ping: vi.fn().mockResolvedValue({ ok: true }),
      listTools: vi.fn().mockResolvedValue({
        tools: [{ name: "guarded_transfer", description: "Transfer" }]
      }),
      callTool: vi.fn().mockResolvedValue({ content: [{ type: "text", text: "{}" }] }),
      close: vi.fn().mockResolvedValue(undefined)
    });
    const config = createBaseConfig();
    const cli = createCli(
      config,
      guardrails,
      createControlPlaneStub(),
      verifyMessage,
      createClient
    );

    await cli.parseAsync(["node", "sentinel", "status", "--agent-id", "agent-a"]);
    await cli.parseAsync([
      "node",
      "sentinel",
      "reset-budget",
      "--agent-id",
      "agent-a"
    ]);
    await cli.parseAsync(["node", "sentinel", "verify", "0.0.2", "42"]);
    await cli.parseAsync(["node", "sentinel", "ping"]);
    await cli.parseAsync(["node", "sentinel", "tools"]);
    await cli.parseAsync([
      "node",
      "sentinel",
      "call",
      "guarded_transfer",
      "--input",
      "{\"agent_id\":\"agent-a\"}"
    ]);

    expect(guardrails.getStatus).toHaveBeenCalledWith("default", "agent-a");
    expect(guardrails.resetBudget).toHaveBeenCalledWith("default", "agent-a");
    expect(verifyMessage).toHaveBeenCalledWith(
      "https://mirror.test",
      "0.0.2",
      "42"
    );
    expect(createClient).toHaveBeenCalledTimes(3);
    expect(createClient.mock.calls[0]?.[0]).toMatchObject({
      command: process.execPath
    });
    await expect(createClient.mock.results[0]?.value).resolves.toMatchObject({
      ping: expect.any(Function)
    });
    expect(console.log).toHaveBeenCalled();
  });

  it("uses the fallback default tenant id when CLI config omits it", async () => {
    const guardrails = {
      getStatus: vi.fn().mockResolvedValue({ ok: true }),
      resetBudget: vi.fn().mockResolvedValue(undefined)
    };
    const cli = createCli(
      {
        ...createBaseConfig(),
        defaultTenantId: undefined
      } as never,
      guardrails,
      createControlPlaneStub()
    );

    await cli.parseAsync(["node", "sentinel", "status", "--agent-id", "agent-a"]);

    expect(guardrails.getStatus).toHaveBeenCalledWith("default", "agent-a");
  });

  it("rejects invalid CLI call input combinations", async () => {
    const inputFile = join(tmpdir(), `sentinel-call-${crypto.randomUUID()}.json`);
    writeFileSync(inputFile, "{}");
    const cli = createCli(
      createBaseConfig(),
      {
        getStatus: vi.fn(),
        resetBudget: vi.fn()
      },
      createControlPlaneStub(),
      vi.fn(),
      vi.fn()
    );
    cli.exitOverride();

    await expect(
      cli.parseAsync([
        "node",
        "sentinel",
        "call",
        "guarded_transfer",
        "--input",
        "{}",
        "--input-file",
        inputFile
      ])
    ).rejects.toThrow("Use either --input or --input-file, not both.");

    await expect(
      cli.parseAsync([
        "node",
        "sentinel",
        "call",
        "guarded_transfer",
        "--input",
        "{bad json}"
      ])
    ).rejects.toThrow();

    await expect(
      cli.parseAsync([
        "node",
        "sentinel",
        "tenant:bind-provider",
        "tenant-a",
        "--provider",
        "stripe"
      ])
    ).rejects.toThrow(
      'Unsupported provider "stripe". Expected one of: circle, coinbase.'
    );

    rmSync(inputFile, { force: true });
  });

  it("normalizes non-Error JSON parse failures", () => {
    const parseSpy = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
      throw "bad";
    });

    expect(() => parseJsonInput("{}")).toThrow("Invalid JSON input.");

    parseSpy.mockRestore();
  });

  it("writes to stdout and stderr through the console logger", () => {
    consoleLogger.info("info only");
    consoleLogger.info("info payload", { ok: true });
    consoleLogger.error("error only");
    consoleLogger.error("error payload", { ok: false });

    expect(console.log).toHaveBeenNthCalledWith(1, "info only");
    expect(console.log).toHaveBeenNthCalledWith(2, "info payload", { ok: true });
    expect(console.error).toHaveBeenNthCalledWith(1, "error only");
    expect(console.error).toHaveBeenNthCalledWith(2, "error payload", {
      ok: false
    });
  });

  it("creates a runtime through the exported bootstrap helper", async () => {
    vi.doMock("ioredis", () => ({
      Redis: vi.fn().mockImplementation((url: string) => ({ url }))
    }));
    vi.doMock("../src/budget.js", () => ({
      createGuardrailService: vi.fn().mockReturnValue("guardrails")
    }));
    vi.doMock("../src/config.js", () => ({
      loadConfig: vi.fn().mockReturnValue(createBaseConfig())
    }));
    vi.doMock("../src/providers.js", () => ({
      getDefaultProviderBinding: vi.fn().mockReturnValue({
        provider: "circle",
        config: {}
      }),
      StoreBackedTenantTreasuryProviderResolver: vi
        .fn()
        .mockImplementation(() => "provider-resolver")
    }));
    vi.doMock("../src/hedera.js", () => ({
      createHederaClientFromEnv: vi.fn().mockReturnValue({
        client: "hedera-client",
        topicId: "topic-id"
      }),
      createHederaPublisher: vi.fn().mockReturnValue("publisher"),
      HederaTopicSubmitter: vi.fn().mockImplementation(() => "submitter")
    }));
    vi.doMock("../src/tenant.js", () => ({
      DefaultTenantResolver: vi.fn().mockImplementation(() => "tenant-resolver")
    }));
    vi.doMock("../src/policy.js", () => ({
      StoreBackedTenantPolicyResolver: vi
        .fn()
        .mockImplementation(() => "policy-resolver")
    }));
    vi.doMock("../src/server.js", () => ({
      createServer: vi.fn().mockReturnValue("server")
    }));

    const { createRuntime } = await import("../src/index.js");
    const runtime = await createRuntime();

    expect(runtime).toEqual({
      config: {
        ...createBaseConfig()
      },
      controlPlane: expect.anything(),
      redisClient: { url: "redis://127.0.0.1:6379" },
      hederaClient: "hedera-client",
      server: "server",
      createMcpServer: expect.any(Function)
    });

    vi.resetModules();
    vi.doUnmock("../src/index.js");
    vi.doUnmock("../src/hedera.js");
  });

  it("runs the CLI main helper and always closes Redis", async () => {
    const quit = vi.fn().mockResolvedValue(undefined);
    const originalArgv = process.argv;
    process.argv = ["node", "sentinel", "status", "--agent-id", "agent-a"];
    vi.doMock("ioredis", () => ({
      Redis: vi.fn().mockImplementation(() => ({ quit }))
    }));
    vi.doMock("../src/config.js", () => ({
      loadConfig: vi.fn().mockReturnValue(createBaseConfig())
    }));
    vi.doMock("../src/budget.js", () => ({
      createGuardrailService: vi.fn().mockReturnValue({
        getStatus: vi.fn().mockResolvedValue({ ok: true }),
        resetBudget: vi.fn().mockResolvedValue(undefined)
      })
    }));
    vi.doMock("../src/providers.js", () => ({
      getDefaultProviderBinding: vi.fn().mockReturnValue({
        provider: "circle",
        config: {}
      })
    }));

    const { main } = await import("../src/cli.js");
    await main();

    process.argv = originalArgv;
    expect(console.log).toHaveBeenCalled();
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it("resolves default MCP server parameters for dist and tsx entrypoints", () => {
    const baseDir = `${tmpdir()}/sentinel-cli-test-${crypto.randomUUID()}`;
    const distDir = join(baseDir, "dist");
    const nodeModulesBin = join(baseDir, "node_modules", ".bin");
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, "index.js"), "console.log('server');");

    const distParams = getDefaultMcpServerParameters(baseDir, { TEST_ENV: "1" });

    expect(distParams).toMatchObject({
      command: process.execPath,
      args: [join(baseDir, "dist", "index.js")],
      cwd: baseDir,
      env: { TEST_ENV: "1" }
    });

    rmSync(distDir, { recursive: true, force: true });
    mkdirSync(nodeModulesBin, { recursive: true });
    writeFileSync(join(nodeModulesBin, "tsx"), "#!/bin/sh\n");

    const tsxParams = getDefaultMcpServerParameters(baseDir, { TEST_ENV: "1" });

    expect(tsxParams).toMatchObject({
      command: join(baseDir, "node_modules", ".bin", "tsx"),
      args: [join(baseDir, "src", "index.ts")]
    });

    rmSync(baseDir, { recursive: true, force: true });
  });

  it("throws when no default MCP server entrypoint can be found", () => {
    const baseDir = `${tmpdir()}/sentinel-cli-empty-${crypto.randomUUID()}`;
    mkdirSync(baseDir, { recursive: true });

    expect(() => getDefaultMcpServerParameters(baseDir, { TEST_ENV: "1" })).toThrow(
      "Unable to locate an MCP server entrypoint."
    );

    rmSync(baseDir, { recursive: true, force: true });
  });

  it("creates an MCP client session over stdio transport", async () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    const ping = vi.fn().mockResolvedValue({ pong: true });
    const listTools = vi.fn().mockResolvedValue({ tools: [] });
    const callTool = vi.fn().mockResolvedValue({ ok: true });
    const close = vi.fn().mockResolvedValue(undefined);

    vi.doMock("@modelcontextprotocol/sdk/client/index.js", () => ({
      Client: vi.fn().mockImplementation(() => ({
        connect,
        ping,
        listTools,
        callTool
      }))
    }));
    vi.doMock("@modelcontextprotocol/sdk/client/stdio.js", () => ({
      StdioClientTransport: vi.fn().mockImplementation(() => ({ close }))
    }));

    const { createMcpClientSession: createSession } = await import("../src/cli.js");
    const session = await createSession({
      command: "node",
      args: ["dist/index.js"]
    });

    expect(await session.ping()).toEqual({ pong: true });
    expect(await session.listTools()).toEqual({ tools: [] });
    expect(
      await session.callTool({ name: "guarded_transfer", arguments: { amount: 1 } })
    ).toEqual({ ok: true });
    await session.close();

    expect(connect).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("passes explicit MCP server overrides through the CLI", async () => {
    const createClient = vi.fn().mockResolvedValue({
      ping: vi.fn().mockResolvedValue({ ok: true }),
      listTools: vi.fn().mockResolvedValue({ tools: [] }),
      callTool: vi.fn().mockResolvedValue({ ok: true }),
      close: vi.fn().mockResolvedValue(undefined)
    });
    const cli = createCli(
      createBaseConfig(),
      {
        getStatus: vi.fn(),
        resetBudget: vi.fn()
      },
      createControlPlaneStub(),
      vi.fn(),
      createClient
    );

    await cli.parseAsync([
      "node",
      "sentinel",
      "--server-command",
      "custom-server",
      "--server-arg",
      "--stdio",
      "--server-cwd",
      "/tmp/custom",
      "ping"
    ]);

    expect(createClient).toHaveBeenCalledWith({
      command: "custom-server",
      args: ["--stdio"],
      cwd: "/tmp/custom",
      env: expect.any(Object)
    });
  });

  it("uses default cwd and empty arguments when calling tools without overrides", async () => {
    const createClient = vi.fn().mockResolvedValue({
      ping: vi.fn().mockResolvedValue({ ok: true }),
      listTools: vi.fn().mockResolvedValue({ tools: [] }),
      callTool: vi.fn().mockResolvedValue({ ok: true }),
      close: vi.fn().mockResolvedValue(undefined)
    });
    const cli = createCli(
      createBaseConfig(),
      {
        getStatus: vi.fn(),
        resetBudget: vi.fn()
      },
      createControlPlaneStub(),
      vi.fn(),
      createClient
    );

    await cli.parseAsync(["node", "sentinel", "call", "guarded_transfer"]);

    expect(createClient).toHaveBeenCalledWith(
      expect.objectContaining({
        command: process.execPath,
        cwd: process.cwd()
      })
    );
  });

  it("uses default cwd when a server command override omits --server-cwd", async () => {
    const createClient = vi.fn().mockResolvedValue({
      ping: vi.fn().mockResolvedValue({ ok: true }),
      listTools: vi.fn().mockResolvedValue({ tools: [] }),
      callTool: vi.fn().mockResolvedValue({ ok: true }),
      close: vi.fn().mockResolvedValue(undefined)
    });
    const cli = createCli(
      createBaseConfig(),
      {
        getStatus: vi.fn(),
        resetBudget: vi.fn()
      },
      createControlPlaneStub(),
      vi.fn(),
      createClient
    );

    await cli.parseAsync([
      "node",
      "sentinel",
      "--server-command",
      "custom-server",
      "tools"
    ]);

    expect(createClient).toHaveBeenCalledWith(
      expect.objectContaining({
        command: "custom-server",
        cwd: process.cwd()
      })
    );
  });

  it("runs the server main helper and connects the stdio transport", async () => {
    const connect = vi.fn().mockResolvedValue(undefined);
    const FakeTransport = vi.fn();
    vi.doMock("@modelcontextprotocol/sdk/server/stdio.js", () => ({
      StdioServerTransport: FakeTransport
    }));
    vi.doMock("ioredis", () => ({
      Redis: vi.fn().mockImplementation(() => ({ url: "redis://127.0.0.1:6379" }))
    }));
    vi.doMock("../src/config.js", () => ({
      loadConfig: vi.fn().mockReturnValue(createBaseConfig())
    }));
    vi.doMock("../src/budget.js", () => ({
      createGuardrailService: vi.fn().mockReturnValue("guardrails")
    }));
    vi.doMock("../src/providers.js", () => ({
      getDefaultProviderBinding: vi.fn().mockReturnValue({
        provider: "circle",
        config: {}
      }),
      StoreBackedTenantTreasuryProviderResolver: vi
        .fn()
        .mockImplementation(() => "provider-resolver")
    }));
    vi.doMock("../src/tenant.js", () => ({
      DefaultTenantResolver: vi.fn().mockImplementation(() => "tenant-resolver")
    }));
    vi.doMock("../src/policy.js", () => ({
      StoreBackedTenantPolicyResolver: vi
        .fn()
        .mockImplementation(() => "policy-resolver")
    }));
    vi.doMock("../src/hedera.js", () => ({
      createHederaClientFromEnv: vi.fn().mockReturnValue({
        client: "hedera-client",
        topicId: "topic-id"
      }),
      createHederaPublisher: vi.fn().mockReturnValue("publisher"),
      HederaTopicSubmitter: vi.fn().mockImplementation(() => "submitter")
    }));
    vi.doMock("../src/server.js", () => ({
      createServer: vi.fn().mockReturnValue({ connect })
    }));

    const { main } = await import("../src/index.js");
    await main();

    expect(FakeTransport).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("runs the server main helper in HTTP mode and starts the HTTP listener", async () => {
    const listen = vi.fn((_port, _host, callback: () => void) => callback());
    vi.doMock("@modelcontextprotocol/sdk/server/stdio.js", () => ({
      StdioServerTransport: vi.fn()
    }));
    vi.doMock("ioredis", () => ({
      Redis: vi.fn().mockImplementation(() => ({ url: "redis://127.0.0.1:6379" }))
    }));
    vi.doMock("../src/config.js", () => ({
      loadConfig: vi.fn().mockReturnValue(
        createBaseConfig({
          transport: "http",
          httpHost: "0.0.0.0",
          httpPort: 8080
        })
      )
    }));
    vi.doMock("../src/budget.js", () => ({
      createGuardrailService: vi.fn().mockReturnValue("guardrails")
    }));
    vi.doMock("../src/providers.js", () => ({
      getDefaultProviderBinding: vi.fn().mockReturnValue({
        provider: "circle",
        config: {}
      }),
      StoreBackedTenantTreasuryProviderResolver: vi
        .fn()
        .mockImplementation(() => "provider-resolver")
    }));
    vi.doMock("../src/tenant.js", () => ({
      DefaultTenantResolver: vi.fn().mockImplementation(() => "tenant-resolver")
    }));
    vi.doMock("../src/policy.js", () => ({
      StoreBackedTenantPolicyResolver: vi
        .fn()
        .mockImplementation(() => "policy-resolver")
    }));
    vi.doMock("../src/hedera.js", () => ({
      createHederaClientFromEnv: vi.fn().mockReturnValue({
        client: "hedera-client",
        topicId: "topic-id"
      }),
      createHederaPublisher: vi.fn().mockReturnValue("publisher"),
      HederaTopicSubmitter: vi.fn().mockImplementation(() => "submitter")
    }));
    vi.doMock("../src/server.js", () => ({
      createServer: vi.fn().mockReturnValue({ connect: vi.fn() })
    }));
    vi.doMock("../src/http.js", () => ({
      createHttpTransportServer: vi.fn().mockResolvedValue({
        server: { listen }
      })
    }));

    const { main } = await import("../src/index.js");
    await main();

    expect(listen).toHaveBeenCalledWith(8080, "0.0.0.0", expect.any(Function));
    expect(console.log).toHaveBeenCalledWith(
      "Sentinel MCP HTTP server listening on http://0.0.0.0:8080/mcp"
    );
  });

  it("submits Hedera topic messages and validates mirror responses", async () => {
    vi
      .spyOn(TopicMessageSubmitTransaction.prototype, "setTopicId")
      .mockImplementation(function () {
        return this;
      });
    vi
      .spyOn(TopicMessageSubmitTransaction.prototype, "setMessage")
      .mockImplementation(function () {
        return this;
      });
    const execute = vi
      .spyOn(TopicMessageSubmitTransaction.prototype, "execute")
      .mockResolvedValue({
        getRecord: vi.fn().mockResolvedValue({
          consensusTimestamp: Timestamp.fromDate(new Date("2026-03-22T08:00:00.000Z"))
        }),
        getReceipt: vi.fn().mockResolvedValue({
          topicSequenceNumber: 42n
        })
      } as never);
    vi.doUnmock("../src/hedera.js");
    const { HederaTopicSubmitter, createHederaClientFromEnv, verifyHederaMessage } =
      await import("../src/hedera.js");
    const submitter = new HederaTopicSubmitter({} as never, {} as never);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ sequence_number: "42" })
      } as never)
      .mockResolvedValueOnce({
        ok: false,
        status: 404
      } as never);

    const publish = await submitter.submitIntent({
      tenant_id: "default",
      agent_id: "agent-a",
      tool: "guarded_transfer",
      amount: 1,
      destination: "0x1111111111111111111111111111111111111111",
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      timestamp: "2026-03-22T08:00:00.000Z"
    });
    const verified = await verifyHederaMessage("https://mirror.test", "0.0.2", "42");

    expect(publish).toEqual({
      intent_hash: expect.any(String),
      hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
      hedera_sequence_number: "42"
    });
    expect(verified).toEqual({ sequence_number: "42" });
    expect(createHederaClientFromEnv({
      transport: "stdio",
      provider: "circle",
      redisUrl: "redis://127.0.0.1:6379",
      controlPlaneDbPath: ":memory:",
      httpHost: "127.0.0.1",
      httpPort: 3000,
      httpAuthMode: "disabled",
      hederaNetwork: "testnet",
      hederaOperatorId: "0.0.1",
      hederaOperatorKey:
        "302e020100300506032b657004220420d35c11f4f22b4dbb35e1f5c8f4f5c664fdb6af1000fbbf624fa7dc5f6be4f0aa",
      hederaTopicId: "0.0.2"
    }).topicId.toString()).toBe("0.0.2");
    expect(createHederaClientFromEnv({
      transport: "stdio",
      provider: "circle",
      redisUrl: "redis://127.0.0.1:6379",
      controlPlaneDbPath: ":memory:",
      httpHost: "127.0.0.1",
      httpPort: 3000,
      httpAuthMode: "disabled",
      hederaNetwork: "mainnet",
      hederaOperatorId: "0.0.1",
      hederaOperatorKey:
        "302e020100300506032b657004220420d35c11f4f22b4dbb35e1f5c8f4f5c664fdb6af1000fbbf624fa7dc5f6be4f0aa",
      hederaTopicId: "0.0.3"
    }).topicId.toString()).toBe("0.0.3");
    await expect(
      verifyHederaMessage("https://mirror.test", "0.0.2", "404")
    ).rejects.toThrow("Failed to verify Hedera message 0.0.2/404: 404");

    execute.mockRestore();
    fetchSpy.mockRestore();
  });

  it("throws when Hedera receipts are incomplete", async () => {
    vi
      .spyOn(TopicMessageSubmitTransaction.prototype, "setTopicId")
      .mockImplementation(function () {
        return this;
      });
    vi
      .spyOn(TopicMessageSubmitTransaction.prototype, "setMessage")
      .mockImplementation(function () {
        return this;
      });
    vi.spyOn(TopicMessageSubmitTransaction.prototype, "execute").mockResolvedValue({
      getRecord: vi.fn().mockResolvedValue({
        consensusTimestamp: null
      }),
      getReceipt: vi.fn().mockResolvedValue({
        topicSequenceNumber: null
      })
    } as never);
    vi.doUnmock("../src/hedera.js");
    const { HederaTopicSubmitter } = await import("../src/hedera.js");
    const submitter = new HederaTopicSubmitter({} as never, {} as never);

    await expect(
      submitter.submitIntent({
        tenant_id: "default",
        agent_id: "agent-a",
        tool: "guarded_transfer",
        amount: 1,
        destination: "0x1111111111111111111111111111111111111111",
        idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
        timestamp: "2026-03-22T08:00:00.000Z"
      })
    ).rejects.toThrow("Hedera receipt did not include a topic sequence number.");
  });

  it("throws when Hedera records are missing consensus timestamps", async () => {
    vi
      .spyOn(TopicMessageSubmitTransaction.prototype, "setTopicId")
      .mockImplementation(function () {
        return this;
      });
    vi
      .spyOn(TopicMessageSubmitTransaction.prototype, "setMessage")
      .mockImplementation(function () {
        return this;
      });
    vi.spyOn(TopicMessageSubmitTransaction.prototype, "execute").mockResolvedValue({
      getRecord: vi.fn().mockResolvedValue({
        consensusTimestamp: null
      }),
      getReceipt: vi.fn().mockResolvedValue({
        topicSequenceNumber: 42n
      })
    } as never);
    vi.doUnmock("../src/hedera.js");
    const { HederaTopicSubmitter } = await import("../src/hedera.js");
    const submitter = new HederaTopicSubmitter({} as never, {} as never);

    await expect(
      submitter.submitIntent({
        tenant_id: "default",
        agent_id: "agent-a",
        tool: "guarded_transfer",
        amount: 1,
        destination: "0x1111111111111111111111111111111111111111",
        idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
        timestamp: "2026-03-22T08:00:00.000Z"
      })
    ).rejects.toThrow("Hedera record did not include a consensus timestamp.");
  });
});
