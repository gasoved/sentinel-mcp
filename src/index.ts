import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createClient } from "redis";

import { createServer } from "./server.js";

async function main(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
  const redisClient = createClient({ url: redisUrl });

  await redisClient.connect();

  const server = createServer(redisClient);
  const transport = new StdioServerTransport();

  await server.connect(transport);
}

main().catch((error: unknown) => {
  console.error("Failed to start Sentinel MCP server", error);
  process.exit(1);
});
