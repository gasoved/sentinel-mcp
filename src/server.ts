import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { GuardrailService } from "./budget.js";
import type { CircleProvider } from "./circle.js";
import { consoleLogger, type Logger } from "./logger.js";
import type { PublishToolEvent } from "./hedera.js";
import {
  guardedRefundSchema,
  guardedTransferSchema,
  handleGuardedRefund,
  handleGuardedTransfer,
  parseGuardedRefundInput,
  parseGuardedTransferInput,
  type ToolDependencies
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
  guardrails: GuardrailService,
  publishToolEvent: PublishToolEvent,
  circleProvider: CircleProvider,
  logger: Logger = consoleLogger
): McpServer {
  const server = new McpServer({
    name: "sentinel-proxy",
    version: "0.1.0"
  });
  const dependencies: ToolDependencies = {
    logger,
    guardrails,
    publishToolEvent,
    circleProvider,
    now: () => new Date()
  };

  server.registerTool(
    "guarded_transfer",
    {
      title: "Guarded Transfer",
      description: "Move USDC from the configured Circle wallet to a destination address with Sentinel guardrails.",
      inputSchema: guardedTransferSchema.shape
    },
    async (input) => {
      const parsed = parseGuardedTransferInput(input);

      if ("error" in parsed) {
        return toToolResponse(parsed);
      }

      const result = await handleGuardedTransfer(dependencies, parsed);

      return toToolResponse(result);
    }
  );

  server.registerTool(
    "guarded_refund",
    {
      title: "Guarded Refund",
      description: "Create a guarded refund request against a provider transfer or payment identifier.",
      inputSchema: guardedRefundSchema.shape
    },
    async (input) => {
      const result = await handleGuardedRefund(
        dependencies,
        parseGuardedRefundInput(input)
      );

      return toToolResponse(result);
    }
  );

  return server;
}
