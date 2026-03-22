import { fileURLToPath } from "node:url";

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Redis } from "ioredis";

import { createGuardrailService } from "./budget.js";
import { loadConfig } from "./config.js";
import { SqliteControlPlaneStore } from "./control-plane.js";
import {
  createHederaClientFromEnv,
  createHederaPublisher,
  HederaTopicSubmitter
} from "./hedera.js";
import { StoreBackedTenantPolicyResolver } from "./policy.js";
import {
  getDefaultProviderBinding,
  StoreBackedTenantTreasuryProviderResolver
} from "./providers.js";
import { createHttpTransportServer } from "./http.js";
import { createServer } from "./server.js";
import { DefaultTenantResolver } from "./tenant.js";

export async function createRuntime(config = loadConfig()) {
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
  const tenantResolver = new DefaultTenantResolver(config.defaultTenantId);
  const treasuryProviders = new StoreBackedTenantTreasuryProviderResolver(
    controlPlane,
    config
  );
  const { client: hederaClient, topicId } = createHederaClientFromEnv(config);
  const hederaSubmitter = new HederaTopicSubmitter(hederaClient, topicId);
  const publishToolEvent = createHederaPublisher(hederaSubmitter);
  const createMcpServer = () =>
    createServer(
      guardrails,
      publishToolEvent,
      tenantResolver,
      policyResolver,
      treasuryProviders
    );
  const server = createMcpServer();

  return { config, controlPlane, redisClient, hederaClient, server, createMcpServer };
}

export async function main(): Promise<void> {
  const config = loadConfig();
  const runtime = await createRuntime(config);

  if (config.transport === "http") {
    const httpTransportServer = await createHttpTransportServer(
      runtime.createMcpServer,
      config
    );

    httpTransportServer.server.listen(config.httpPort, config.httpHost, () => {
      console.log(
        `Sentinel MCP HTTP server listening on http://${config.httpHost}:${config.httpPort}/mcp`
      );
    });
    return;
  }

  const transport = new StdioServerTransport();
  await runtime.server.connect(transport);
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
