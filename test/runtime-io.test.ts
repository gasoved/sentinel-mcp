import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Timestamp, TopicMessageSubmitTransaction } from "@hashgraph/sdk";

import { createCli } from "../src/cli.js";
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

  afterEach(() => {
    console.log = originalLog;
    console.error = originalError;
    vi.restoreAllMocks();
    vi.resetModules();
    vi.unmock("../src/index.js");
    vi.unmock("../src/hedera.js");
  });

  it("registers both MCP tools and returns structured results", async () => {
    const registerTool = vi.spyOn(McpServer.prototype, "registerTool");
    const { dependencies } = createToolDependencies();

    createServer(
      dependencies.guardrails,
      dependencies.publishToolEvent,
      dependencies.treasuryProvider,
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

  it("builds CLI commands for status, reset-budget, and verify", async () => {
    const guardrails = {
      getStatus: vi.fn().mockResolvedValue({ ok: true }),
      resetBudget: vi.fn().mockResolvedValue(undefined)
    };
    const verifyMessage = vi.fn().mockResolvedValue({ verified: true });
    const config = {
      hederaMirrorNodeUrl: "https://mirror.test",
      provider: "circle",
      redisUrl: "redis://127.0.0.1:6379",
      hederaNetwork: "testnet",
      hederaOperatorId: "0.0.1",
      hederaOperatorKey: "key",
      hederaTopicId: "0.0.2",
      circleEnvironment: "sandbox",
      circleChain: "ETH",
      coinbaseNetwork: "base-sepolia"
    } as const;
    const cli = createCli(config, guardrails, verifyMessage);

    await cli.parseAsync(["node", "sentinel", "status", "--agent-id", "agent-a"]);
    await cli.parseAsync([
      "node",
      "sentinel",
      "reset-budget",
      "--agent-id",
      "agent-a"
    ]);
    await cli.parseAsync(["node", "sentinel", "verify", "0.0.2", "42"]);

    expect(guardrails.getStatus).toHaveBeenCalledWith("agent-a");
    expect(guardrails.resetBudget).toHaveBeenCalledWith("agent-a");
    expect(verifyMessage).toHaveBeenCalledWith(
      "https://mirror.test",
      "0.0.2",
      "42"
    );
    expect(console.log).toHaveBeenCalled();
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
      loadConfig: vi.fn().mockReturnValue({
        provider: "circle",
        redisUrl: "redis://127.0.0.1:6379",
        hederaNetwork: "testnet",
        hederaOperatorId: "0.0.1",
        hederaOperatorKey: "key",
        hederaTopicId: "0.0.2",
        hederaMirrorNodeUrl: "https://mirror.test",
        circleApiKey: "circle-key",
        circleEnvironment: "sandbox",
        circleWalletId: "wallet-1",
        circleChain: "ETH",
        coinbaseNetwork: "base-sepolia"
      })
    }));
    vi.doMock("../src/providers.js", () => ({
      createTreasuryProvider: vi.fn().mockReturnValue("provider")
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
      createServer: vi.fn().mockReturnValue("server")
    }));

    const { createRuntime } = await import("../src/index.js");
    const runtime = createRuntime();

    expect(runtime).toEqual({
      config: {
        provider: "circle",
        redisUrl: "redis://127.0.0.1:6379",
        hederaNetwork: "testnet",
        hederaOperatorId: "0.0.1",
        hederaOperatorKey: "key",
        hederaTopicId: "0.0.2",
        hederaMirrorNodeUrl: "https://mirror.test",
        circleApiKey: "circle-key",
        circleEnvironment: "sandbox",
        circleWalletId: "wallet-1",
        circleChain: "ETH",
        coinbaseNetwork: "base-sepolia"
      },
      redisClient: { url: "redis://127.0.0.1:6379" },
      hederaClient: "hedera-client",
      server: "server"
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
      loadConfig: vi.fn().mockReturnValue({
        provider: "circle",
        redisUrl: "redis://127.0.0.1:6379",
        hederaNetwork: "testnet",
        hederaOperatorId: "0.0.1",
        hederaOperatorKey: "key",
        hederaTopicId: "0.0.2",
        hederaMirrorNodeUrl: "https://mirror.test",
        circleEnvironment: "sandbox",
        circleChain: "ETH",
        coinbaseNetwork: "base-sepolia"
      })
    }));
    vi.doMock("../src/budget.js", () => ({
      createGuardrailService: vi.fn().mockReturnValue({
        getStatus: vi.fn().mockResolvedValue({ ok: true }),
        resetBudget: vi.fn().mockResolvedValue(undefined)
      })
    }));

    const { main } = await import("../src/cli.js");
    await main();

    process.argv = originalArgv;
    expect(console.log).toHaveBeenCalled();
    expect(quit).toHaveBeenCalledTimes(1);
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
      loadConfig: vi.fn().mockReturnValue({
        provider: "circle",
        redisUrl: "redis://127.0.0.1:6379",
        hederaNetwork: "testnet",
        hederaOperatorId: "0.0.1",
        hederaOperatorKey: "key",
        hederaTopicId: "0.0.2",
        hederaMirrorNodeUrl: "https://mirror.test",
        circleApiKey: "circle-key",
        circleEnvironment: "sandbox",
        circleWalletId: "wallet-1",
        circleChain: "ETH",
        coinbaseNetwork: "base-sepolia"
      })
    }));
    vi.doMock("../src/budget.js", () => ({
      createGuardrailService: vi.fn().mockReturnValue("guardrails")
    }));
    vi.doMock("../src/providers.js", () => ({
      createTreasuryProvider: vi.fn().mockReturnValue("provider")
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
      hederaNetwork: "testnet",
      hederaOperatorId: "0.0.1",
      hederaOperatorKey:
        "302e020100300506032b657004220420d35c11f4f22b4dbb35e1f5c8f4f5c664fdb6af1000fbbf624fa7dc5f6be4f0aa",
      hederaTopicId: "0.0.2"
    }).topicId.toString()).toBe("0.0.2");
    expect(createHederaClientFromEnv({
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
