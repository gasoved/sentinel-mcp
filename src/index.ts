import { fileURLToPath } from "node:url";

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Redis } from "ioredis";

import { createGuardrailService } from "./budget.js";
import { loadConfig } from "./config.js";
import {
  createHederaClientFromEnv,
  createHederaPublisher,
  HederaTopicSubmitter
} from "./hedera.js";
import { createTreasuryProvider } from "./providers.js";
import { createServer } from "./server.js";

export function createRuntime(config = loadConfig()) {
  const redisClient = new Redis(config.redisUrl);
  const guardrails = createGuardrailService(redisClient);
  const treasuryProvider = createTreasuryProvider(config);
  const { client: hederaClient, topicId } = createHederaClientFromEnv(config);
  const hederaSubmitter = new HederaTopicSubmitter(hederaClient, topicId);
  const publishToolEvent = createHederaPublisher(hederaSubmitter);
  const server = createServer(guardrails, publishToolEvent, treasuryProvider);

  return { config, redisClient, hederaClient, server };
}

export async function main(): Promise<void> {
  const config = loadConfig();
  const { server } = createRuntime(config);
  const transport = new StdioServerTransport();

  await server.connect(transport);
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];

/* c8 ignore next 6 */
if (isEntrypoint) {
  main().catch((error: unknown) => {
    console.error("Failed to start Sentinel MCP server", error);
    process.exit(1);
  });
}
