import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { consoleLogger, type Logger } from "./logger.js";
import {
  guardedRefundSchema,
  guardedTransferSchema,
  handleGuardedRefund,
  handleGuardedTransfer
} from "./tools.js";

export function createServer(logger: Logger = consoleLogger): McpServer {
  const server = new McpServer({
    name: "sentinel-proxy",
    version: "0.1.0"
  });

  server.registerTool(
    "guarded_transfer",
    {
      title: "Guarded Transfer",
      description: "Proxy a guarded transfer request for downstream approval.",
      inputSchema: guardedTransferSchema.shape
    },
    async (input) => {
      const result = handleGuardedTransfer(logger, guardedTransferSchema.parse(input));

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          }
        ],
        structuredContent: result
      };
    }
  );

  server.registerTool(
    "guarded_refund",
    {
      title: "Guarded Refund",
      description: "Proxy a guarded refund request for downstream approval.",
      inputSchema: guardedRefundSchema.shape
    },
    async (input) => {
      const result = handleGuardedRefund(logger, guardedRefundSchema.parse(input));

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result)
          }
        ],
        structuredContent: result
      };
    }
  );

  return server;
}
