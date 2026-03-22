import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Redis } from "ioredis";

import { createGuardrailService } from "./budget.js";
import { createCircleProvider } from "./circle.js";
import { loadConfig } from "./config.js";
import {
  createHederaClientFromEnv,
  createHederaPublisher,
  HederaTopicSubmitter
} from "./hedera.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const redisClient = new Redis(config.redisUrl);
  const guardrails = createGuardrailService(redisClient);
  const circleProvider = createCircleProvider(config);
  const { client: hederaClient, topicId } = createHederaClientFromEnv(config);
  const hederaSubmitter = new HederaTopicSubmitter(hederaClient, topicId);
  const publishToolEvent = createHederaPublisher(hederaSubmitter);
  const server = createServer(guardrails, publishToolEvent, circleProvider);
  const transport = new StdioServerTransport();

  await server.connect(transport);
}

main().catch((error: unknown) => {
  console.error("Failed to start Sentinel MCP server", error);
  process.exit(1);
});
