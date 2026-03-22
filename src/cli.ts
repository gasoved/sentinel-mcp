import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { Redis } from "ioredis";

import type { GuardrailService } from "./budget.js";
import { createGuardrailService } from "./budget.js";
import { loadConfig, type SentinelConfig } from "./config.js";
import { verifyHederaMessage } from "./hedera.js";

export function createCli(
  config: SentinelConfig,
  guardrails: Pick<GuardrailService, "getStatus" | "resetBudget">,
  verifyMessage: typeof verifyHederaMessage = verifyHederaMessage
): Command {
  const program = new Command();

  program
    .name("sentinel")
    .description("Sentinel MCP diagnostics")
    .showHelpAfterError();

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
      const result = await verifyMessage(
        config.hederaMirrorNodeUrl,
        topicId,
        sequenceNumber
      );

      console.log(JSON.stringify(result, null, 2));
    });

  return program;
}

export async function main(): Promise<void> {
  const config = loadConfig();
  const redisClient = new Redis(config.redisUrl);
  const guardrails = createGuardrailService(redisClient);
  const program = createCli(config, guardrails);

  try {
    await program.parseAsync(process.argv);
  } finally {
    await redisClient.quit();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];

/* c8 ignore next 6 */
if (isEntrypoint) {
  main().catch((error: unknown) => {
    console.error("CLI command failed", error);
    process.exit(1);
  });
}
