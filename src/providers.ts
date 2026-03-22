import { Chain } from "@circle-fin/circle-sdk";

import { createCircleProvider } from "./circle.js";
import { createCoinbaseProvider } from "./coinbase.js";
import type { SentinelConfig } from "./config.js";
import type {
  ControlPlaneStore,
  TenantProviderBinding
} from "./control-plane.js";
import type { TreasuryProvider } from "./provider.js";
import { DEFAULT_TENANT_ID } from "./tenant.js";
import type { ProviderName } from "./types.js";

export function parseProviderName(value: string): ProviderName {
  if (value === "circle" || value === "coinbase") {
    return value;
  }

  throw new Error(
    `Unsupported provider "${value}". Expected one of: circle, coinbase.`
  );
}

function tenantEnvPrefix(tenantId: string): string {
  return `SENTINEL_TENANT_${tenantId
    .replace(/[^a-zA-Z0-9]/g, "_")
    .toUpperCase()}`;
}

function getTenantEnv(
  tenantId: string,
  env: NodeJS.ProcessEnv,
  name: string
): string | undefined {
  if (tenantId === DEFAULT_TENANT_ID) {
    return env[name];
  }

  return env[`${tenantEnvPrefix(tenantId)}_${name}`];
}

function createProviderFromBinding(
  tenantId: string,
  provider: string,
  bindingConfig: Record<string, unknown>,
  config: SentinelConfig,
  env: NodeJS.ProcessEnv
): TreasuryProvider {
  const providerName = parseProviderName(provider);

  if (providerName === "coinbase") {
    return createCoinbaseProvider({
      coinbaseApiKeyId:
        getTenantEnv(tenantId, env, "COINBASE_API_KEY_ID") ??
        config.coinbaseApiKeyId!,
      coinbaseApiKeySecret:
        getTenantEnv(tenantId, env, "COINBASE_API_KEY_SECRET") ??
        config.coinbaseApiKeySecret!,
      coinbaseWalletSecret:
        getTenantEnv(tenantId, env, "COINBASE_WALLET_SECRET") ??
        config.coinbaseWalletSecret!,
      coinbaseBasePath:
        (bindingConfig.coinbaseBasePath as string | undefined) ??
        config.coinbaseBasePath,
      coinbaseSourceAddress:
        (bindingConfig.coinbaseSourceAddress as string | undefined) ??
        getTenantEnv(tenantId, env, "COINBASE_SOURCE_ADDRESS") ??
        config.coinbaseSourceAddress!,
      coinbaseNetwork:
        (bindingConfig.coinbaseNetwork as
          | SentinelConfig["coinbaseNetwork"]
          | undefined) ?? config.coinbaseNetwork,
      coinbaseUsdcContractAddress:
        (bindingConfig.coinbaseUsdcContractAddress as string | undefined) ??
        getTenantEnv(tenantId, env, "COINBASE_USDC_CONTRACT_ADDRESS") ??
        config.coinbaseUsdcContractAddress!
    });
  }

  return createCircleProvider({
    circleApiKey:
      getTenantEnv(tenantId, env, "CIRCLE_API_KEY") ?? config.circleApiKey!,
    circleEnvironment:
      (bindingConfig.circleEnvironment as
        | SentinelConfig["circleEnvironment"]
        | undefined) ?? config.circleEnvironment,
    circleWalletId:
      (bindingConfig.circleWalletId as string | undefined) ??
      getTenantEnv(tenantId, env, "CIRCLE_WALLET_ID") ??
      config.circleWalletId!,
    circleChain:
      ((bindingConfig.circleChain as string | undefined) ?? config.circleChain) as Chain
  });
}

export function getDefaultProviderBinding(
  config: SentinelConfig
): TenantProviderBinding {
  if (parseProviderName(config.provider) === "coinbase") {
    return {
      provider: "coinbase",
      config: {
        coinbaseBasePath: config.coinbaseBasePath,
        coinbaseSourceAddress: config.coinbaseSourceAddress,
        coinbaseNetwork: config.coinbaseNetwork,
        coinbaseUsdcContractAddress: config.coinbaseUsdcContractAddress
      }
    };
  }

  return {
    provider: "circle",
    config: {
      circleEnvironment: config.circleEnvironment,
      circleWalletId: config.circleWalletId,
      circleChain: config.circleChain
    }
  };
}

export interface TenantTreasuryProviderResolver {
  resolve(tenantId: string): Promise<TreasuryProvider>;
}

export class StoreBackedTenantTreasuryProviderResolver
  implements TenantTreasuryProviderResolver
{
  constructor(
    private readonly store: ControlPlaneStore,
    private readonly config: SentinelConfig,
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  async resolve(tenantId: string): Promise<TreasuryProvider> {
    const binding =
      (await this.store.getProviderBinding(tenantId)) ??
      (tenantId === this.config.defaultTenantId
        ? getDefaultProviderBinding(this.config)
        : null);

    if (binding === null) {
      throw new Error(`No provider binding configured for tenant "${tenantId}".`);
    }

    return createProviderFromBinding(
      tenantId,
      binding.provider,
      binding.config,
      this.config,
      this.env
    );
  }
}

export function createTreasuryProvider(config: SentinelConfig): TreasuryProvider {
  return createProviderFromBinding(
    config.defaultTenantId,
    config.provider,
    getDefaultProviderBinding(config).config,
    config,
    process.env
  );
}
