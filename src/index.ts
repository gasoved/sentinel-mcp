import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createClient } from "redis";

import {
  createHederaClientFromEnv,
  HederaTopicSubmitter
} from "./hedera.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
  const redisClient = createClient({ url: redisUrl });
  const { client: hederaClient, topicId } = createHederaClientFromEnv();
  const hederaSubmitter = new HederaTopicSubmitter(hederaClient, topicId);

  await redisClient.connect();

  const server = createServer(redisClient, hederaSubmitter);
  const transport = new StdioServerTransport();

  await server.connect(transport);
}

main().catch((error: unknown) => {
  console.error("Failed to start Sentinel MCP server", error);
  process.exit(1);
});
