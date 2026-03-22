import { randomUUID } from "node:crypto";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from "node:http";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import type { SentinelConfig } from "./config.js";

interface SessionTransportMap {
  [sessionId: string]: StreamableHTTPServerTransport;
}

function writeJson(
  res: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>
): void {
  res.writeHead(statusCode, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

function writeText(
  res: ServerResponse,
  statusCode: number,
  message: string
): void {
  res.writeHead(statusCode, { "content-type": "text/plain; charset=utf-8" });
  res.end(message);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return undefined;
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function isInitializeRequest(body: unknown): boolean {
  if (typeof body !== "object" || body === null) {
    return false;
  }

  const method = (body as Record<string, unknown>).method;
  return method === "initialize";
}

function getSessionId(req: IncomingMessage): string | undefined {
  const header = req.headers["mcp-session-id"];

  if (Array.isArray(header)) {
    return header[0];
  }

  return header;
}

function isAuthorized(req: IncomingMessage, config: SentinelConfig): boolean {
  if (config.httpAuthMode === "disabled") {
    return true;
  }

  const authorization = req.headers.authorization;
  return authorization === `Bearer ${config.httpBearerToken}`;
}

export interface HttpServerHandle {
  server: Server;
  close(): Promise<void>;
}

export async function createHttpTransportServer(
  createMcpServer: () => McpServer,
  config: SentinelConfig
): Promise<HttpServerHandle> {
  const transports: SessionTransportMap = {};

  const server = createHttpServer(async (req, res) => {
    if (req.url === "/health" && req.method === "GET") {
      writeJson(res, 200, { ok: true });
      return;
    }

    if (req.url !== "/mcp") {
      writeText(res, 404, "Not Found");
      return;
    }

    if (!isAuthorized(req, config)) {
      writeJson(res, 401, {
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message: "Unauthorized"
        },
        id: null
      });
      return;
    }

    try {
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const sessionId = getSessionId(req);

        if (sessionId !== undefined) {
          const existingTransport = transports[sessionId];

          if (existingTransport === undefined) {
            writeJson(res, 404, {
              jsonrpc: "2.0",
              error: {
                code: -32000,
                message: `Session "${sessionId}" not found.`
              },
              id: null
            });
            return;
          }

          await existingTransport.handleRequest(req, res, body);
          return;
        }

        if (!isInitializeRequest(body)) {
          writeJson(res, 400, {
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message: "Bad Request: No valid session ID provided"
            },
            id: null
          });
          return;
        }

        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (newSessionId) => {
            transports[newSessionId] = transport;
          }
        });

        transport.onclose = () => {
          const activeSessionId = transport.sessionId;

          if (activeSessionId !== undefined) {
            delete transports[activeSessionId];
          }
        };

        await createMcpServer().connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      if (req.method === "GET" || req.method === "DELETE") {
        const sessionId = getSessionId(req);

        if (sessionId === undefined) {
          writeText(res, 400, "Invalid or missing session ID");
          return;
        }

        const transport = transports[sessionId];

        if (transport === undefined) {
          writeText(res, 404, "Unknown session ID");
          return;
        }

        await transport.handleRequest(req, res);
        return;
      }

      writeText(res, 405, "Method Not Allowed");
    } catch (error) {
      if (res.headersSent) {
        return;
      }

      writeJson(res, 500, {
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message:
            error instanceof Error ? error.message : "Internal server error"
        },
        id: null
      });
    }
  });

  return {
    server,
    close: async () =>
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      })
  };
}
