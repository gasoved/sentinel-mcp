import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StdioClientTransport,
  type StdioServerParameters
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { Command, InvalidArgumentError } from "commander";
import { Redis } from "ioredis";

import type { GuardrailService } from "./budget.js";
import { createGuardrailService } from "./budget.js";
import { loadConfig, type SentinelConfig } from "./config.js";
import type { ControlPlaneStore } from "./control-plane.js";
import { SqliteControlPlaneStore } from "./control-plane.js";
import { verifyHederaMessage } from "./hedera.js";
import { StoreBackedTenantPolicyResolver } from "./policy.js";
import { getDefaultProviderBinding, parseProviderName } from "./providers.js";

export interface McpClientSession {
  ping(): Promise<unknown>;
  listTools(): Promise<{ tools: Array<{ name: string; description?: string }> }>;
  callTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<unknown>;
  close(): Promise<void>;
}

export type McpClientFactory = (
  server: StdioServerParameters
) => Promise<McpClientSession>;

export function parseJsonInput(value: string): Record<string, unknown> {
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch (error) {
    throw new InvalidArgumentError(
      error instanceof Error ? error.message : "Invalid JSON input."
    );
  }
}

function parseProviderInput(value: string): "circle" | "coinbase" {
  try {
    return parseProviderName(value);
  } catch (error) {
    throw new InvalidArgumentError(
      error instanceof Error ? error.message : "Invalid provider."
    );
  }
}

function parseJsonFile(path: string): Record<string, unknown> {
  return parseJsonInput(readFileSync(path, "utf8"));
}

export function getDefaultMcpServerParameters(
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
): StdioServerParameters {
  const distEntrypoint = `${cwd}/dist/index.js`;
  const localTsx = `${cwd}/node_modules/.bin/tsx`;

  if (existsSync(distEntrypoint)) {
    return {
      command: process.execPath,
      args: [distEntrypoint],
      cwd,
      env: Object.fromEntries(
        Object.entries(env).filter((entry): entry is [string, string] => {
          return typeof entry[1] === "string";
        })
      )
    };
  }

  if (existsSync(localTsx)) {
    return {
      command: localTsx,
      args: [`${cwd}/src/index.ts`],
      cwd,
      env: Object.fromEntries(
        Object.entries(env).filter((entry): entry is [string, string] => {
          return typeof entry[1] === "string";
        })
      )
    };
  }

  throw new Error(
    "Unable to locate an MCP server entrypoint. Build the project or install local dependencies first."
  );
}

export async function createMcpClientSession(
  server: StdioServerParameters
): Promise<McpClientSession> {
  const client = new Client({
    name: "sentinel-cli",
    version: "0.1.0"
  });
  const transport = new StdioClientTransport({
    ...server,
    stderr: "inherit"
  });

  await client.connect(transport);

  return {
    ping: () => client.ping(),
    listTools: () => client.listTools(),
    callTool: (params) => client.callTool(params),
    close: () => transport.close()
  };
}

function resolveServerParameters(
  options: {
    serverCommand?: string;
    serverArg?: string[];
    serverCwd?: string;
  },
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env
): StdioServerParameters {
  if (options.serverCommand !== undefined) {
    return {
      command: options.serverCommand,
      args: options.serverArg,
      cwd: options.serverCwd ?? cwd,
      env: Object.fromEntries(
        Object.entries(env).filter((entry): entry is [string, string] => {
          return typeof entry[1] === "string";
        })
      )
    };
  }

  return getDefaultMcpServerParameters(cwd, env);
}

async function withMcpClient<T>(
  options: {
    serverCommand?: string;
    serverArg?: string[];
    serverCwd?: string;
  },
  clientFactory: McpClientFactory,
  action: (client: McpClientSession) => Promise<T>
): Promise<T> {
  const client = await clientFactory(resolveServerParameters(options));

  try {
    return await action(client);
  } finally {
    await client.close();
  }
}

export function createCli(
  config: SentinelConfig,
  guardrails: Pick<GuardrailService, "getStatus" | "resetBudget">,
  controlPlaneOrVerify:
    | Pick<
        ControlPlaneStore,
        "listTenants" | "getTenant" | "ensureTenant" | "setPolicy" | "bindProvider"
      >
    | typeof verifyHederaMessage = {
    listTenants: async () => [],
    getTenant: async () => null,
    ensureTenant: async () => undefined,
    setPolicy: async () => undefined,
    bindProvider: async () => undefined
  },
  verifyMessageOrCreateClient:
    | typeof verifyHederaMessage
    | McpClientFactory = verifyHederaMessage,
  createClient: McpClientFactory = createMcpClientSession
): Command {
  const program = new Command();
  const defaultTenantId = config.defaultTenantId ?? "default";
  const controlPlane =
    typeof controlPlaneOrVerify === "function"
      ? {
          /* c8 ignore next */
          listTenants: async () => [],
          /* c8 ignore next */
          getTenant: async () => null,
          /* c8 ignore next */
          ensureTenant: async () => undefined,
          /* c8 ignore next */
          setPolicy: async () => undefined,
          /* c8 ignore next */
          bindProvider: async () => undefined
        }
      : controlPlaneOrVerify;
  const verifyMessage =
    typeof controlPlaneOrVerify === "function"
      ? controlPlaneOrVerify
      : (verifyMessageOrCreateClient as typeof verifyHederaMessage);
  const compatibilityClientFactory =
    verifyMessageOrCreateClient as McpClientFactory | undefined;
  const clientFactory =
    typeof controlPlaneOrVerify === "function" &&
    compatibilityClientFactory !== undefined
      ? compatibilityClientFactory
      : createClient;

  program
    .name("sentinel")
    .description("Sentinel MCP diagnostics and JSON-RPC debugger")
    .showHelpAfterError();

  program
    .option("--server-command <command>", "Override the MCP server command")
    .option(
      "--server-arg <arg>",
      "Append an argument to the MCP server command",
      (value, previous: string[] = []) => [...previous, value],
      []
    )
    .option("--server-cwd <cwd>", "Override the MCP server working directory");

  program
    .command("status")
    .requiredOption("--agent-id <agentId>", "Agent identifier")
    .option("--tenant-id <tenantId>", "Tenant identifier", defaultTenantId)
    .action(async ({ agentId, tenantId }: { agentId: string; tenantId: string }) => {
      const status = await guardrails.getStatus(tenantId, agentId);

      console.log(JSON.stringify(status, null, 2));
    });

  program
    .command("reset-budget")
    .requiredOption("--agent-id <agentId>", "Agent identifier")
    .option("--tenant-id <tenantId>", "Tenant identifier", defaultTenantId)
    .action(async ({ agentId, tenantId }: { agentId: string; tenantId: string }) => {
      await guardrails.resetBudget(tenantId, agentId);
      console.log(`Budget window cleared for ${tenantId}/${agentId}`);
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

  program
    .command("tenant:list")
    .description("List configured tenants")
    .action(async () => {
      console.log(JSON.stringify(await controlPlane.listTenants(), null, 2));
    });

  program
    .command("tenant:create")
    .argument("<tenantId>", "Tenant identifier")
    .option("--name <displayName>", "Tenant display name")
    .description("Create or update a tenant record")
    .action(async (tenantId: string, options: { name?: string }) => {
      await controlPlane.ensureTenant({
        tenant_id: tenantId,
        display_name: options.name ?? tenantId
      });
      console.log(`Tenant ready: ${tenantId}`);
    });

  program
    .command("tenant:show")
    .argument("<tenantId>", "Tenant identifier")
    .description("Show tenant policy and provider binding")
    .action(async (tenantId: string) => {
      console.log(JSON.stringify(await controlPlane.getTenant(tenantId), null, 2));
    });

  program
    .command("tenant:set-policy")
    .argument("<tenantId>", "Tenant identifier")
    .option("--input <json>", "Inline JSON object with the tenant policy", parseJsonInput)
    .option("--input-file <path>", "Path to a JSON file with the tenant policy", parseJsonFile)
    .description("Set a tenant policy override")
    .action(
      async (
        tenantId: string,
        options: {
          input?: Record<string, unknown>;
          inputFile?: Record<string, unknown>;
        }
      ) => {
        if (options.input !== undefined && options.inputFile !== undefined) {
          throw new InvalidArgumentError(
            "Use either --input or --input-file, not both."
          );
        }

        await controlPlane.setPolicy(tenantId, options.input ?? options.inputFile ?? {});
        console.log(`Tenant policy updated: ${tenantId}`);
      }
    );

  program
    .command("tenant:bind-provider")
    .argument("<tenantId>", "Tenant identifier")
    .requiredOption("--provider <provider>", "Provider name", parseProviderInput)
    .option(
      "--input <json>",
      "Inline JSON object with non-secret provider config",
      parseJsonInput
    )
    .option(
      "--input-file <path>",
      "Path to a JSON file with non-secret provider config",
      parseJsonFile
    )
    .description("Bind a provider to a tenant")
    .action(
      async (
        tenantId: string,
        options: {
          provider: "circle" | "coinbase";
          input?: Record<string, unknown>;
          inputFile?: Record<string, unknown>;
        }
      ) => {
        if (options.input !== undefined && options.inputFile !== undefined) {
          throw new InvalidArgumentError(
            "Use either --input or --input-file, not both."
          );
        }

        await controlPlane.bindProvider(tenantId, {
          provider: options.provider,
          config: options.input ?? options.inputFile ?? {}
        });
        console.log(`Tenant provider updated: ${tenantId}`);
      }
    );

  program
    .command("ping")
    .description("Open an MCP stdio session and execute the JSON-RPC ping handshake")
    .action(async (_, command) => {
      const result = await withMcpClient(command.optsWithGlobals(), clientFactory, (client) =>
        client.ping()
      );

      console.log(JSON.stringify(result, null, 2));
    });

  program
    .command("tools")
    .description("List tools exposed by the MCP server over JSON-RPC")
    .action(async (_, command) => {
      const result = await withMcpClient(command.optsWithGlobals(), clientFactory, (client) =>
        client.listTools()
      );

      console.log(JSON.stringify(result, null, 2));
    });

  program
    .command("call")
    .description("Call an MCP tool over JSON-RPC using the same interface an agent would use")
    .argument("<toolName>", "Tool name to invoke")
    .option("--input <json>", "Inline JSON object with tool arguments", parseJsonInput)
    .option("--input-file <path>", "Path to a JSON file with tool arguments", parseJsonFile)
    .action(
      async (
        toolName: string,
        options: {
          input?: Record<string, unknown>;
          inputFile?: Record<string, unknown>;
          serverCommand?: string;
          serverArg?: string[];
          serverCwd?: string;
        },
        command
      ) => {
        if (options.input !== undefined && options.inputFile !== undefined) {
          throw new InvalidArgumentError(
            "Use either --input or --input-file, not both."
          );
        }

        const argumentsPayload = options.input ?? options.inputFile ?? {};
        const result = await withMcpClient(
          command.optsWithGlobals(),
          clientFactory,
          (client) =>
            client.callTool({
              name: toolName,
              arguments: argumentsPayload
            })
        );

        console.log(JSON.stringify(result, null, 2));
      }
    );

  return program;
}

export async function main(): Promise<void> {
  const config = loadConfig();
  const redisClient = new Redis(config.redisUrl);
  const controlPlane = new SqliteControlPlaneStore(config.controlPlaneDbPath);
  await controlPlane.initialize();
  await controlPlane.ensureTenant({
    tenant_id: config.defaultTenantId,
    display_name: "Default Tenant"
  });
  await controlPlane.bindProvider(
    config.defaultTenantId,
    getDefaultProviderBinding(config)
  );
  const policyResolver = new StoreBackedTenantPolicyResolver(controlPlane);
  const guardrails = createGuardrailService(redisClient, policyResolver);
  const program = createCli(config, guardrails, controlPlane);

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
