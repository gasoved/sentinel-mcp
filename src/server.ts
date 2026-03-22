import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { consoleLogger, type Logger } from "./logger.js";
import { createBudgetChecker, type BudgetRedisClient } from "./budget.js";
import { createHederaPublisher, type HederaSubmitter } from "./hedera.js";
import {
  guardedRefundSchema,
  guardedTransferSchema,
  handleGuardedRefund,
  handleGuardedTransfer
} from "./tools.js";

function toToolResponse(result: { [key: string]: unknown }) {
  const isError = "error" in result;

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(result)
      }
    ],
    structuredContent: result,
    isError
  };
}

export function createServer(
  redisClient: BudgetRedisClient,
  hederaSubmitter: HederaSubmitter,
  logger: Logger = consoleLogger
): McpServer {
  const server = new McpServer({
    name: "sentinel-proxy",
    version: "0.1.0"
  });
  const dependencies = {
    logger,
    checkBudget: createBudgetChecker(redisClient),
    publishToolEvent: createHederaPublisher(hederaSubmitter)
  };

  server.registerTool(
    "guarded_transfer",
    {
      title: "Guarded Transfer",
      description: "Proxy a guarded transfer request for downstream approval.",
      inputSchema: guardedTransferSchema.shape
    },
    async (input) => {
      const result = await handleGuardedTransfer(
        dependencies,
        guardedTransferSchema.parse(input)
      );

      return toToolResponse(result);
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
      const result = await handleGuardedRefund(
        dependencies,
        guardedRefundSchema.parse(input)
      );

      return toToolResponse(result);
    }
  );

  return server;
}
