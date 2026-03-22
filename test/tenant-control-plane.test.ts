import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/circle.js", () => ({
  createCircleProvider: vi.fn().mockImplementation((config: unknown) => ({
    name: "circle",
    config,
    supports: () => true
  }))
}));
vi.mock("../src/coinbase.js", () => ({
  createCoinbaseProvider: vi.fn().mockImplementation((config: unknown) => ({
    name: "coinbase",
    config,
    supports: () => true
  }))
}));

import { createCli } from "../src/cli.js";
import { SqliteControlPlaneStore } from "../src/control-plane.js";
import {
  DEFAULT_TENANT_POLICY,
  mergePolicy,
  StaticTenantPolicyResolver,
  StoreBackedTenantPolicyResolver
} from "../src/policy.js";
import {
  getDefaultProviderBinding,
  parseProviderName,
  StoreBackedTenantTreasuryProviderResolver
} from "../src/providers.js";
import {
  DEFAULT_TENANT_ID,
  DefaultTenantResolver,
  toTenantContext
} from "../src/tenant.js";

describe("tenant, control plane, and provider helpers", () => {
  beforeEach(() => {
    console.log = vi.fn();
  });

  it("resolves tenant ids and builds tenant context", () => {
    const resolver = new DefaultTenantResolver();

    expect(DEFAULT_TENANT_ID).toBe("default");
    expect(resolver.resolveTenantId({})).toBe("default");
    expect(resolver.resolveTenantId({ tenant_id: " tenant-a " })).toBe("tenant-a");
    expect(resolver.resolveTenantId({ tenant_id: "" })).toBe("default");
    expect(
      toTenantContext(
        {
          tenant_id: "tenant-a",
          agent_id: "agent-a"
        },
        resolver
      )
    ).toEqual({
      tenant_id: "tenant-a",
      agent_id: "agent-a"
    });
  });

  it("merges tenant policies from static and store-backed resolvers", async () => {
    const staticResolver = new StaticTenantPolicyResolver(DEFAULT_TENANT_POLICY, new Map([
      [
        "tenant-a",
        {
          maxPerDay: 999
        }
      ]
    ]));
    const storeResolver = new StoreBackedTenantPolicyResolver({
      getPolicy: vi.fn().mockResolvedValue({
        maxPerTransaction: 25,
        allowedProviders: ["circle"]
      })
    });

    expect(await staticResolver.resolve("tenant-a")).toMatchObject({
      maxPerDay: 999,
      maxPerTransaction: 500
    });
    expect(await storeResolver.resolve("tenant-b")).toEqual({
      maxPerTransaction: 25,
      maxPerDay: 2000,
      maxTransactionsPerMinute: 5,
      allowedProviders: ["circle"],
      approvalThreshold: null
    });
    expect(mergePolicy(DEFAULT_TENANT_POLICY, null)).toEqual(DEFAULT_TENANT_POLICY);
  });

  it("stores tenants, policies, and provider bindings in sqlite", async () => {
    const databasePath = join(
      tmpdir(),
      `sentinel-control-plane-${crypto.randomUUID()}.sqlite`
    );
    const store = new SqliteControlPlaneStore(databasePath);

    await store.initialize();
    await store.ensureTenant({
      tenant_id: "tenant-a",
      display_name: "Tenant A"
    });
    await store.setPolicy("tenant-a", { maxPerDay: 777 });
    await store.bindProvider("tenant-a", {
      provider: "circle",
      config: { circleChain: "ETH" }
    });

    expect(existsSync(databasePath)).toBe(true);
    expect(await store.listTenants()).toEqual([
      {
        tenant_id: "tenant-a",
        display_name: "Tenant A",
        created_at: expect.any(String)
      }
    ]);
    expect(await store.getTenant("missing")).toBeNull();
    expect(await store.getPolicy("missing")).toBeNull();
    expect(await store.getProviderBinding("missing")).toBeNull();
    expect(await store.getTenant("tenant-a")).toEqual({
      tenant_id: "tenant-a",
      display_name: "Tenant A",
      created_at: expect.any(String),
      policy: { maxPerDay: 777 },
      provider_binding: {
        provider: "circle",
        config: { circleChain: "ETH" }
      }
    });

    rmSync(databasePath, { force: true });
  });

  it("normalizes null sqlite policy and provider configs", async () => {
    const store = new SqliteControlPlaneStore(":memory:");
    await store.initialize();
    await store.ensureTenant({
      tenant_id: "tenant-a",
      display_name: "Tenant A"
    });
    await store.setPolicy("tenant-a", null as never);
    await store.bindProvider("tenant-a", {
      provider: "circle",
      config: null as never
    });

    expect(await store.getTenant("tenant-a")).toEqual({
      tenant_id: "tenant-a",
      display_name: "Tenant A",
      created_at: expect.any(String),
      policy: {},
      provider_binding: {
        provider: "circle",
        config: {}
      }
    });
  });

  it("resolves default and tenant-specific provider bindings", async () => {
    const config = {
      defaultTenantId: "default",
      provider: "circle",
      redisUrl: "redis://127.0.0.1:6379",
      controlPlaneDbPath: ":memory:",
      hederaNetwork: "testnet",
      hederaOperatorId: "0.0.1",
      hederaOperatorKey: "key",
      hederaTopicId: "0.0.2",
      hederaMirrorNodeUrl: "https://mirror.test",
      circleApiKey: "circle-key",
      circleEnvironment: "sandbox",
      circleWalletId: "wallet-1",
      circleChain: "ETH",
      coinbaseApiKeyId: "coinbase-key-id",
      coinbaseApiKeySecret: "coinbase-key-secret",
      coinbaseWalletSecret: "coinbase-wallet-secret",
      coinbaseBasePath: "https://coinbase.test",
      coinbaseSourceAddress: "0x1111111111111111111111111111111111111111",
      coinbaseNetwork: "base-sepolia",
      coinbaseUsdcContractAddress: "0x2222222222222222222222222222222222222222"
    } as const;
    const resolver = new StoreBackedTenantTreasuryProviderResolver(
      {
        getProviderBinding: vi.fn().mockImplementation(async (tenantId: string) => {
          if (tenantId === "tenant-a") {
            return {
              provider: "coinbase",
              config: {
                coinbaseNetwork: "base",
                coinbaseSourceAddress:
                  "0x3333333333333333333333333333333333333333",
                coinbaseUsdcContractAddress:
                  "0x4444444444444444444444444444444444444444"
              }
            };
          }

          return null;
        })
      } as never,
      config,
      {
        SENTINEL_TENANT_TENANT_A_COINBASE_API_KEY_ID: "tenant-key-id",
        SENTINEL_TENANT_TENANT_A_COINBASE_API_KEY_SECRET: "tenant-key-secret",
        SENTINEL_TENANT_TENANT_A_COINBASE_WALLET_SECRET: "tenant-wallet-secret"
      }
    );

    expect(getDefaultProviderBinding(config)).toEqual({
      provider: "circle",
      config: {
        circleEnvironment: "sandbox",
        circleWalletId: "wallet-1",
        circleChain: "ETH"
      }
    });
    expect(await resolver.resolve("default")).toMatchObject({
      name: "circle",
      config: expect.objectContaining({
        circleApiKey: "circle-key",
        circleWalletId: "wallet-1"
      })
    });
    expect(await resolver.resolve("tenant-a")).toMatchObject({
      name: "coinbase",
      config: expect.objectContaining({
        coinbaseApiKeyId: "tenant-key-id",
        coinbaseApiKeySecret: "tenant-key-secret",
        coinbaseWalletSecret: "tenant-wallet-secret",
        coinbaseNetwork: "base"
      })
    });
    await expect(resolver.resolve("tenant-missing")).rejects.toThrow(
      'No provider binding configured for tenant "tenant-missing".'
    );
  });

  it("rejects unsupported provider names during parsing and provider resolution", async () => {
    expect(() => parseProviderName("stripe")).toThrow(
      'Unsupported provider "stripe". Expected one of: circle, coinbase.'
    );

    const resolver = new StoreBackedTenantTreasuryProviderResolver(
      {
        getProviderBinding: vi.fn().mockResolvedValue({
          provider: "stripe",
          config: {}
        })
      } as never,
      {
        defaultTenantId: "default",
        provider: "circle",
        redisUrl: "redis://127.0.0.1:6379",
        controlPlaneDbPath: ":memory:",
        hederaNetwork: "testnet",
        hederaOperatorId: "0.0.1",
        hederaOperatorKey: "key",
        hederaTopicId: "0.0.2",
        hederaMirrorNodeUrl: "https://mirror.test",
        circleApiKey: "circle-key",
        circleEnvironment: "sandbox",
        circleWalletId: "wallet-1",
        circleChain: "ETH",
        coinbaseApiKeyId: "coinbase-key-id",
        coinbaseApiKeySecret: "coinbase-key-secret",
        coinbaseWalletSecret: "coinbase-wallet-secret",
        coinbaseBasePath: "https://coinbase.test",
        coinbaseSourceAddress: "0x1111111111111111111111111111111111111111",
        coinbaseNetwork: "base-sepolia",
        coinbaseUsdcContractAddress:
          "0x2222222222222222222222222222222222222222"
      } as const
    );

    await expect(resolver.resolve("tenant-a")).rejects.toThrow(
      'Unsupported provider "stripe". Expected one of: circle, coinbase.'
    );
  });

  it("resolves tenant-specific circle bindings from prefixed env vars", async () => {
    const config = {
      defaultTenantId: "default",
      provider: "circle",
      redisUrl: "redis://127.0.0.1:6379",
      controlPlaneDbPath: ":memory:",
      hederaNetwork: "testnet",
      hederaOperatorId: "0.0.1",
      hederaOperatorKey: "key",
      hederaTopicId: "0.0.2",
      hederaMirrorNodeUrl: "https://mirror.test",
      circleApiKey: "circle-key",
      circleEnvironment: "sandbox",
      circleWalletId: "wallet-1",
      circleChain: "ETH",
      coinbaseApiKeyId: "coinbase-key-id",
      coinbaseApiKeySecret: "coinbase-key-secret",
      coinbaseWalletSecret: "coinbase-wallet-secret",
      coinbaseBasePath: "https://coinbase.test",
      coinbaseSourceAddress: "0x1111111111111111111111111111111111111111",
      coinbaseNetwork: "base-sepolia",
      coinbaseUsdcContractAddress: "0x2222222222222222222222222222222222222222"
    } as const;
    const resolver = new StoreBackedTenantTreasuryProviderResolver(
      {
        getProviderBinding: vi.fn().mockResolvedValue({
          provider: "circle",
          config: {}
        })
      } as never,
      config,
      {
        SENTINEL_TENANT_TENANT_A_CIRCLE_API_KEY: "tenant-circle-key",
        SENTINEL_TENANT_TENANT_A_CIRCLE_WALLET_ID: "tenant-wallet"
      }
    );

    expect(await resolver.resolve("tenant-a")).toMatchObject({
      name: "circle",
      config: expect.objectContaining({
        circleApiKey: "tenant-circle-key",
        circleWalletId: "tenant-wallet",
        circleEnvironment: "sandbox"
      })
    });
  });

  it("falls back to shared provider defaults when tenant bindings omit fields", async () => {
    const config = {
      defaultTenantId: "default",
      provider: "coinbase",
      redisUrl: "redis://127.0.0.1:6379",
      controlPlaneDbPath: ":memory:",
      hederaNetwork: "testnet",
      hederaOperatorId: "0.0.1",
      hederaOperatorKey: "key",
      hederaTopicId: "0.0.2",
      hederaMirrorNodeUrl: "https://mirror.test",
      circleApiKey: "circle-key",
      circleEnvironment: "sandbox",
      circleWalletId: "wallet-1",
      circleChain: "ETH",
      coinbaseApiKeyId: "coinbase-key-id",
      coinbaseApiKeySecret: "coinbase-key-secret",
      coinbaseWalletSecret: "coinbase-wallet-secret",
      coinbaseBasePath: "https://coinbase.test",
      coinbaseSourceAddress: "0x1111111111111111111111111111111111111111",
      coinbaseNetwork: "base-sepolia",
      coinbaseUsdcContractAddress: "0x2222222222222222222222222222222222222222"
    } as const;
    const resolver = new StoreBackedTenantTreasuryProviderResolver(
      {
        getProviderBinding: vi
          .fn()
          .mockResolvedValue({ provider: "coinbase", config: {} })
      } as never,
      config,
      {
        SENTINEL_TENANT_TENANT_A_COINBASE_API_KEY_ID: "tenant-key-id",
        SENTINEL_TENANT_TENANT_A_COINBASE_API_KEY_SECRET: "tenant-key-secret",
        SENTINEL_TENANT_TENANT_A_COINBASE_WALLET_SECRET: "tenant-wallet-secret"
      }
    );
    const circleResolver = new StoreBackedTenantTreasuryProviderResolver(
      {
        getProviderBinding: vi
          .fn()
          .mockResolvedValue({ provider: "circle", config: {} })
      } as never,
      {
        ...config,
        provider: "circle"
      },
      {
        SENTINEL_TENANT_TENANT_B_CIRCLE_API_KEY: "tenant-circle-key"
      }
    );

    expect(await resolver.resolve("tenant-a")).toMatchObject({
      name: "coinbase",
      config: expect.objectContaining({
        coinbaseApiKeyId: "tenant-key-id",
        coinbaseSourceAddress: "0x1111111111111111111111111111111111111111",
        coinbaseNetwork: "base-sepolia",
        coinbaseUsdcContractAddress: "0x2222222222222222222222222222222222222222"
      })
    });
    expect(await circleResolver.resolve("tenant-b")).toMatchObject({
      name: "circle",
      config: expect.objectContaining({
        circleApiKey: "tenant-circle-key",
        circleWalletId: "wallet-1",
        circleChain: "ETH"
      })
    });
  });

  it("supports tenant administration commands from the cli", async () => {
    const inputFile = join(tmpdir(), `tenant-policy-${crypto.randomUUID()}.json`);
    writeFileSync(inputFile, JSON.stringify({ maxPerDay: 333 }));
    const guardrails = {
      getStatus: vi.fn().mockResolvedValue({ ok: true }),
      resetBudget: vi.fn().mockResolvedValue(undefined)
    };
    const controlPlane = {
      listTenants: vi.fn().mockResolvedValue([{ tenant_id: "tenant-a" }]),
      getTenant: vi.fn().mockResolvedValue({ tenant_id: "tenant-a" }),
      ensureTenant: vi.fn().mockResolvedValue(undefined),
      setPolicy: vi.fn().mockResolvedValue(undefined),
      bindProvider: vi.fn().mockResolvedValue(undefined)
    };
    const cli = createCli(
      {
        defaultTenantId: "default",
        provider: "circle",
        redisUrl: "redis://127.0.0.1:6379",
        controlPlaneDbPath: ":memory:",
        hederaNetwork: "testnet",
        hederaOperatorId: "0.0.1",
        hederaOperatorKey: "key",
        hederaTopicId: "0.0.2",
        hederaMirrorNodeUrl: "https://mirror.test",
        circleEnvironment: "sandbox",
        circleChain: "ETH",
        coinbaseNetwork: "base-sepolia"
      } as const,
      guardrails,
      controlPlane
    );
    cli.exitOverride();

    await cli.parseAsync(["node", "sentinel", "tenant:list"]);
    await cli.parseAsync(["node", "sentinel", "tenant:create", "tenant-a", "--name", "Tenant A"]);
    await cli.parseAsync(["node", "sentinel", "tenant:show", "tenant-a"]);
    await cli.parseAsync([
      "node",
      "sentinel",
      "tenant:set-policy",
      "tenant-a",
      "--input-file",
      inputFile
    ]);
    await cli.parseAsync([
      "node",
      "sentinel",
      "tenant:bind-provider",
      "tenant-a",
      "--provider",
      "coinbase",
      "--input",
      "{\"coinbaseNetwork\":\"base\"}"
    ]);

    await expect(
      cli.parseAsync([
        "node",
        "sentinel",
        "tenant:set-policy",
        "tenant-a",
        "--input",
        "{}",
        "--input-file",
        inputFile
      ])
    ).rejects.toThrow("Use either --input or --input-file, not both.");
    await expect(
      cli.parseAsync([
        "node",
        "sentinel",
        "tenant:bind-provider",
        "tenant-a",
        "--provider",
        "circle",
        "--input",
        "{}",
        "--input-file",
        inputFile
      ])
    ).rejects.toThrow("Use either --input or --input-file, not both.");

    expect(controlPlane.listTenants).toHaveBeenCalledTimes(1);
    expect(controlPlane.ensureTenant).toHaveBeenCalledWith({
      tenant_id: "tenant-a",
      display_name: "Tenant A"
    });
    expect(controlPlane.getTenant).toHaveBeenCalledWith("tenant-a");
    expect(controlPlane.setPolicy).toHaveBeenCalledWith("tenant-a", {
      maxPerDay: 333
    });
    expect(controlPlane.bindProvider).toHaveBeenCalledWith("tenant-a", {
      provider: "coinbase",
      config: {
        coinbaseNetwork: "base"
      }
    });

    rmSync(inputFile, { force: true });
  });

  it("supports old cli compatibility mode for tenant commands and client fallback", async () => {
    const cli = createCli(
      {
        defaultTenantId: "default",
        provider: "circle",
        redisUrl: "redis://127.0.0.1:6379",
        controlPlaneDbPath: ":memory:",
        hederaNetwork: "testnet",
        hederaOperatorId: "0.0.1",
        hederaOperatorKey: "key",
        hederaTopicId: "0.0.2",
        hederaMirrorNodeUrl: "https://mirror.test",
        circleEnvironment: "sandbox",
        circleChain: "ETH",
        coinbaseNetwork: "base-sepolia"
      } as const,
      {
        getStatus: vi.fn().mockResolvedValue({ ok: true }),
        resetBudget: vi.fn().mockResolvedValue(undefined)
      },
      vi.fn().mockResolvedValue({ ok: true })
    );

    await cli.parseAsync(["node", "sentinel", "tenant:list"]);
    await cli.parseAsync(["node", "sentinel", "tenant:create", "tenant-a"]);
    await cli.parseAsync(["node", "sentinel", "tenant:show", "tenant-a"]);
    await cli.parseAsync(["node", "sentinel", "tenant:set-policy", "tenant-a"]);
    await cli.parseAsync([
      "node",
      "sentinel",
      "tenant:bind-provider",
      "tenant-a",
      "--provider",
      "circle"
    ]);

    const invalidCli = createCli(
      {
        defaultTenantId: "default",
        provider: "circle",
        redisUrl: "redis://127.0.0.1:6379",
        controlPlaneDbPath: ":memory:",
        hederaNetwork: "testnet",
        hederaOperatorId: "0.0.1",
        hederaOperatorKey: "key",
        hederaTopicId: "0.0.2",
        hederaMirrorNodeUrl: "https://mirror.test",
        circleEnvironment: "sandbox",
        circleChain: "ETH",
        coinbaseNetwork: "base-sepolia"
      } as const,
      {
        getStatus: vi.fn().mockResolvedValue({ ok: true }),
        resetBudget: vi.fn().mockResolvedValue(undefined)
      },
      vi.fn().mockResolvedValue({ ok: true })
    );
    invalidCli.exitOverride();

    await expect(
      invalidCli.parseAsync(["node", "sentinel", "ping"])
    ).rejects.toThrow();
  });
});
