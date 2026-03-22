import { afterEach, describe, expect, it, vi } from "vitest";

function createBaseConfig(overrides: Record<string, unknown> = {}) {
  return {
    defaultTenantId: "default",
    transport: "http",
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

type MockResponse = {
  headersSent: boolean;
  statusCode?: number;
  headers?: Record<string, string>;
  body?: string;
  writeHead: (statusCode: number, headers?: Record<string, string>) => void;
  end: (body?: string) => void;
};

function createMockResponse(): MockResponse {
  return {
    headersSent: false,
    writeHead(statusCode, headers) {
      this.statusCode = statusCode;
      this.headers = headers;
      this.headersSent = true;
    },
    end(body) {
      this.body = body;
      this.headersSent = true;
    }
  };
}

function createMockRequest(options: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  rawChunk?: string;
}) {
  const payload =
    options.rawChunk !== undefined
      ? [options.rawChunk]
      : options.body === undefined
      ? []
      : [Buffer.from(JSON.stringify(options.body), "utf8")];

  return {
    method: options.method,
    url: options.url,
    headers: options.headers ?? {},
    async *[Symbol.asyncIterator]() {
      for (const chunk of payload) {
        yield chunk;
      }
    }
  };
}

describe("http transport server routing", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    vi.doUnmock("node:http");
    vi.doUnmock("@modelcontextprotocol/sdk/server/streamableHttp.js");
  });

  it("serves health, creates sessions, reuses sessions, and terminates sessions", async () => {
    let requestHandler:
      | ((req: any, res: MockResponse) => Promise<void> | void)
      | undefined;
    const connect = vi.fn().mockResolvedValue(undefined);
    const FakeTransport = vi.fn().mockImplementation(function (this: any, options) {
      this.sessionId = options.sessionIdGenerator?.();
      this.onclose = undefined;
      this.handleRequest = vi.fn(async (req, res, body) => {
        if (req.method === "POST" && body?.method === "initialize") {
          options.onsessioninitialized?.(this.sessionId);
          res.writeHead(200, {
            "content-type": "application/json",
            "mcp-session-id": this.sessionId
          });
          res.end(JSON.stringify({ ok: true, phase: "init" }));
          return;
        }

        if (req.method === "GET") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.end("event: message\n\n");
          return;
        }

        if (req.method === "DELETE") {
          res.writeHead(204);
          res.end();
          this.onclose?.();
          return;
        }

        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, phase: "existing" }));
      });
    });
    vi.doMock("node:http", () => ({
      createServer: vi.fn().mockImplementation((handler) => {
        requestHandler = handler;
        return {
          close: (callback?: (error?: Error) => void) => callback?.()
        };
      })
    }));
    vi.doMock("@modelcontextprotocol/sdk/server/streamableHttp.js", () => ({
      StreamableHTTPServerTransport: FakeTransport
    }));

    const { createHttpTransportServer } = await import("../src/http.js");
    const handle = await createHttpTransportServer(
      () => ({ connect }) as never,
      createBaseConfig()
    );

    const health = createMockResponse();
    await requestHandler?.(createMockRequest({ method: "GET", url: "/health" }), health);

    const init = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: { "content-type": "application/json" },
        rawChunk: JSON.stringify({ method: "initialize" })
      }),
      init
    );

    const existingPost = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: {
          "content-type": "application/json",
          "mcp-session-id": init.headers?.["mcp-session-id"] ?? ""
        },
        body: { method: "tools/list" }
      }),
      existingPost
    );

    const getStream = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "GET",
        url: "/mcp",
        headers: { "mcp-session-id": init.headers?.["mcp-session-id"] ?? "" }
      }),
      getStream
    );

    const terminate = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "DELETE",
        url: "/mcp",
        headers: { "mcp-session-id": init.headers?.["mcp-session-id"] ?? "" }
      }),
      terminate
    );

    const missingAfterDelete = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "GET",
        url: "/mcp",
        headers: { "mcp-session-id": init.headers?.["mcp-session-id"] ?? "" }
      }),
      missingAfterDelete
    );

    expect(health.statusCode).toBe(200);
    expect(health.body).toBe(JSON.stringify({ ok: true }));
    expect(init.statusCode).toBe(200);
    expect(init.headers?.["mcp-session-id"]).toBeTypeOf("string");
    expect(existingPost.statusCode).toBe(200);
    expect(existingPost.body).toContain("existing");
    expect(getStream.statusCode).toBe(200);
    expect(getStream.body).toContain("event: message");
    expect(terminate.statusCode).toBe(204);
    expect(missingAfterDelete.statusCode).toBe(404);
    expect(connect).toHaveBeenCalledTimes(1);

    await handle.close();
  });

  it("rejects unauthorized and malformed requests and handles internal errors", async () => {
    let requestHandler:
      | ((req: any, res: MockResponse) => Promise<void> | void)
      | undefined;
    const connect = vi.fn().mockResolvedValue(undefined);
    const FakeTransport = vi.fn().mockImplementation(function (this: any, options) {
      this.sessionId = options.sessionIdGenerator?.();
      this.onclose = undefined;
      this.handleRequest = vi.fn(async (_req, res, body) => {
        if (body?.params?.explode === true) {
          throw new Error("boom");
        }

        options.onsessioninitialized?.(this.sessionId);
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": this.sessionId
        });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    vi.doMock("node:http", () => ({
      createServer: vi.fn().mockImplementation((handler) => {
        requestHandler = handler;
        return {
          close: (callback?: (error?: Error) => void) => callback?.()
        };
      })
    }));
    vi.doMock("@modelcontextprotocol/sdk/server/streamableHttp.js", () => ({
      StreamableHTTPServerTransport: FakeTransport
    }));

    const { createHttpTransportServer } = await import("../src/http.js");
    await createHttpTransportServer(
      () => ({ connect }) as never,
      createBaseConfig({
        httpAuthMode: "bearer",
        httpBearerToken: "secret-token"
      })
    );

    const unauthorized = createMockResponse();
    await requestHandler?.(
      createMockRequest({ method: "GET", url: "/mcp" }),
      unauthorized
    );

    const notFound = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "GET",
        url: "/missing",
        headers: { authorization: "Bearer secret-token" }
      }),
      notFound
    );

    const badInit = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: {
          authorization: "Bearer secret-token",
          "content-type": "application/json"
        },
        body: { method: "tools/list" }
      }),
      badInit
    );

    const emptyPost = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: {
          authorization: "Bearer secret-token",
          "content-type": "application/json"
        }
      }),
      emptyPost
    );

    const unknownSessionPost = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: {
          authorization: "Bearer secret-token",
          "content-type": "application/json",
          "mcp-session-id": "missing-session"
        },
        body: { method: "tools/list" }
      }),
      unknownSessionPost
    );

    const missingSessionGet = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "GET",
        url: "/mcp",
        headers: { authorization: "Bearer secret-token" }
      }),
      missingSessionGet
    );

    const unknownSessionGet = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "GET",
        url: "/mcp",
        headers: {
          authorization: "Bearer secret-token",
          "mcp-session-id": "missing-session"
        }
      }),
      unknownSessionGet
    );

    const methodNotAllowed = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "PATCH",
        url: "/mcp",
        headers: { authorization: "Bearer secret-token" }
      }),
      methodNotAllowed
    );

    const init = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: {
          authorization: "Bearer secret-token",
          "content-type": "application/json"
        },
        body: { method: "initialize" }
      }),
      init
    );

    const transportError = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: {
          authorization: "Bearer secret-token",
          "content-type": "application/json",
          "mcp-session-id": init.headers?.["mcp-session-id"] ?? ""
        },
        body: { params: { explode: true } }
      }),
      transportError
    );

    expect(unauthorized.statusCode).toBe(401);
    expect(notFound.statusCode).toBe(404);
    expect(badInit.statusCode).toBe(400);
    expect(emptyPost.statusCode).toBe(400);
    expect(unknownSessionPost.statusCode).toBe(404);
    expect(missingSessionGet.statusCode).toBe(400);
    expect(unknownSessionGet.statusCode).toBe(404);
    expect(methodNotAllowed.statusCode).toBe(405);
    expect(init.statusCode).toBe(200);
    expect(transportError.statusCode).toBe(500);
    expect(transportError.body).toContain("boom");
  });

  it("preserves headers-sent errors, handles non-Error failures, and rejects failed close operations", async () => {
    let requestHandler:
      | ((req: any, res: MockResponse) => Promise<void> | void)
      | undefined;
    let closeWithError = false;
    const connect = vi.fn().mockResolvedValue(undefined);
    const FakeTransport = vi.fn().mockImplementation(function (this: any, options) {
      this.sessionId = options.sessionIdGenerator?.();
      this.onclose = undefined;
      this.handleRequest = vi.fn(async (_req, res, body) => {
        if (body?.method === "initialize") {
          options.onsessioninitialized?.(this.sessionId);
          res.writeHead(200, {
            "content-type": "application/json",
            "mcp-session-id": this.sessionId
          });
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        if (body?.params?.headersSent === true) {
          res.writeHead(202, { "content-type": "application/json" });
          res.end(JSON.stringify({ partial: true }));
          throw new Error("late failure");
        }

        throw "bad";
      });
    });
    vi.doMock("node:http", () => ({
      createServer: vi.fn().mockImplementation((handler) => {
        requestHandler = handler;
        return {
          close: (callback?: (error?: Error) => void) =>
            callback?.(closeWithError ? new Error("close failed") : undefined)
        };
      })
    }));
    vi.doMock("@modelcontextprotocol/sdk/server/streamableHttp.js", () => ({
      StreamableHTTPServerTransport: FakeTransport
    }));

    const { createHttpTransportServer } = await import("../src/http.js");
    const handle = await createHttpTransportServer(
      () => ({ connect }) as never,
      createBaseConfig()
    );

    const init = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: { "content-type": "application/json" },
        body: { method: "initialize" }
      }),
      init
    );

    const headersSentError = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: {
          "content-type": "application/json",
          "mcp-session-id": [init.headers?.["mcp-session-id"] ?? "", "ignored"] as never
        },
        body: { params: { headersSent: true } }
      }),
      headersSentError
    );

    const nonErrorFailure = createMockResponse();
    await requestHandler?.(
      createMockRequest({
        method: "POST",
        url: "/mcp",
        headers: {
          "content-type": "application/json",
          "mcp-session-id": init.headers?.["mcp-session-id"] ?? ""
        },
        body: { params: { explode: "string" } }
      }),
      nonErrorFailure
    );

    expect(headersSentError.statusCode).toBe(202);
    expect(headersSentError.body).toContain("partial");
    expect(nonErrorFailure.statusCode).toBe(500);
    expect(nonErrorFailure.body).toContain("Internal server error");

    await handle.close();
    closeWithError = true;
    await expect(handle.close()).rejects.toThrow("close failed");
  });
});
