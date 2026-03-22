import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({
  name: "sentinel-cli-fixture",
  version: "0.1.0"
});

server.registerTool(
  "guarded_transfer",
  {
    title: "Guarded Transfer",
    description: "Fixture guarded transfer tool",
    inputSchema: {
      agent_id: z.string(),
      destination_address: z.string(),
      amount: z.number(),
      idempotency_key: z.string()
    }
  },
  async () => ({
    content: [
      {
        type: "text",
        text: JSON.stringify({
          status: "PENDING",
          tenant_id: "default",
          provider: "circle"
        })
      }
    ],
    structuredContent: {
      status: "PENDING",
      tenant_id: "default",
      provider: "circle"
    },
    isError: false
  })
);

await server.connect(new StdioServerTransport());
const keepAlive = setInterval(() => {}, 1 << 30);
process.stdin.resume();

process.stdin.on("end", () => {
  clearInterval(keepAlive);
  process.exit(0);
});
