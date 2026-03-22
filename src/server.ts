import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { GuardrailService } from "./budget.js";
import type { PublishToolEvent } from "./hedera.js";
import { consoleLogger, type Logger } from "./logger.js";
import type { TenantPolicyResolver } from "./policy.js";
import type { TenantTreasuryProviderResolver } from "./providers.js";
import type { TenantResolver } from "./tenant.js";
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
  tenantResolver: TenantResolver,
  policyResolver: TenantPolicyResolver,
  treasuryProviders: TenantTreasuryProviderResolver,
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
    tenantResolver,
    policyResolver,
    treasuryProviders,
    now: () => new Date()
  };

  server.registerTool(
    "guarded_transfer",
    {
      title: "Guarded Transfer",
      description:
        "Move USDC through the configured treasury provider to a destination address with Sentinel guardrails.",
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
      description:
        "Create a guarded refund request against a provider transfer or payment identifier when supported by the active treasury provider.",
      inputSchema: guardedRefundSchema.shape
    },
    async (input) => {
      const parsed = parseGuardedRefundInput(input);

      if ("error" in parsed) {
        return toToolResponse(parsed);
      }

      const result = await handleGuardedRefund(dependencies, parsed);

      return toToolResponse(result);
    }
  );

  return server;
}
