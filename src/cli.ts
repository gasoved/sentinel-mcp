import { Command } from "commander";
import { Redis } from "ioredis";

import { createGuardrailService } from "./budget.js";
import { loadConfig } from "./config.js";
import { verifyHederaMessage } from "./hedera.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const redisClient = new Redis(config.redisUrl);
  const guardrails = createGuardrailService(redisClient);
  const program = new Command();

  program.name("sentinel").description("Sentinel MCP diagnostics");

  program
    .command("status")
    .requiredOption("--agent-id <agentId>", "Agent identifier")
    .action(async ({ agentId }: { agentId: string }) => {
      const status = await guardrails.getStatus(agentId);

      console.log(JSON.stringify(status, null, 2));
    });

  program
    .command("reset-budget")
    .requiredOption("--agent-id <agentId>", "Agent identifier")
    .action(async ({ agentId }: { agentId: string }) => {
      await guardrails.resetBudget(agentId);
      console.log(`Budget window cleared for ${agentId}`);
    });

  program
    .command("verify")
    .argument("<topicId>", "Hedera topic id")
    .argument("<sequenceNumber>", "Hedera topic sequence number")
    .action(async (topicId: string, sequenceNumber: string) => {
      const result = await verifyHederaMessage(
        config.hederaMirrorNodeUrl,
        topicId,
        sequenceNumber
      );

      console.log(JSON.stringify(result, null, 2));
    });

  await program.parseAsync(process.argv);
  await redisClient.quit();
}

main().catch((error: unknown) => {
  console.error("CLI command failed", error);
  process.exit(1);
});
