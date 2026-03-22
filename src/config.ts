import { Chain } from "@circle-fin/circle-sdk";

import type { ProviderName } from "./types.js";

export type SentinelTransport = "stdio" | "http";
export type SentinelHttpAuthMode = "disabled" | "bearer";

type CoinbaseNetwork =
  | "base"
  | "base-sepolia"
  | "ethereum"
  | "ethereum-sepolia"
  | "avalanche"
  | "polygon"
  | "optimism"
  | "arbitrum";

export interface SentinelConfig {
  defaultTenantId: string;
  transport: SentinelTransport;
  provider: ProviderName;
  redisUrl: string;
  controlPlaneDbPath: string;
  httpHost: string;
  httpPort: number;
  httpAuthMode: SentinelHttpAuthMode;
  httpBearerToken?: string;
  hederaNetwork: "testnet" | "mainnet";
  hederaOperatorId: string;
  hederaOperatorKey: string;
  hederaTopicId: string;
  hederaMirrorNodeUrl: string;
  circleApiKey?: string;
  circleEnvironment: "sandbox" | "production";
  circleWalletId?: string;
  circleChain: Chain;
  coinbaseApiKeyId?: string;
  coinbaseApiKeySecret?: string;
  coinbaseWalletSecret?: string;
  coinbaseBasePath?: string;
  coinbaseSourceAddress?: string;
  coinbaseNetwork: CoinbaseNetwork;
  coinbaseUsdcContractAddress?: string;
}

function requireEnv(name: string, env: NodeJS.ProcessEnv): string {
  const value = env[name];

  if (value === undefined || value.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function getDefaultMirrorNodeUrl(network: "testnet" | "mainnet"): string {
  return network === "mainnet"
    ? "https://mainnet-public.mirrornode.hedera.com"
    : "https://testnet.mirrornode.hedera.com";
}

function parseTransport(value: string | undefined): SentinelTransport {
  if (value === undefined || value === "stdio") {
    return "stdio";
  }

  if (value === "http") {
    return "http";
  }

  throw new Error(
    `Unsupported SENTINEL_TRANSPORT value: ${value}. Expected one of stdio, http`
  );
}

function parsePort(value: string | undefined, defaultValue: number): number {
  if (value === undefined || value.trim() === "") {
    return defaultValue;
  }

  const port = Number(value);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Unsupported SENTINEL_HTTP_PORT value: ${value}. Expected a valid TCP port.`);
  }

  return port;
}

function parseHttpAuthMode(value: string | undefined): SentinelHttpAuthMode {
  if (value === undefined || value === "disabled") {
    return "disabled";
  }

  if (value === "bearer") {
    return "bearer";
  }

  throw new Error(
    `Unsupported SENTINEL_HTTP_AUTH_MODE value: ${value}. Expected one of disabled, bearer`
  );
}

function parseCircleChain(value: string): Chain {
  const normalized = value.toUpperCase();

  if (!Object.values(Chain).includes(normalized as Chain)) {
    throw new Error(
      `Unsupported CIRCLE_CHAIN value: ${value}. Expected one of ${Object.values(Chain).join(", ")}`
    );
  }

  return normalized as Chain;
}

function parseProvider(value: string | undefined): ProviderName {
  if (value === "coinbase") {
    return "coinbase";
  }

  return "circle";
}

function parseCoinbaseNetwork(value: string | undefined): CoinbaseNetwork {
  const normalized = (value ?? "base-sepolia").toLowerCase();
  const supportedNetworks: CoinbaseNetwork[] = [
    "base",
    "base-sepolia",
    "ethereum",
    "ethereum-sepolia",
    "avalanche",
    "polygon",
    "optimism",
    "arbitrum"
  ];

  if (!supportedNetworks.includes(normalized as CoinbaseNetwork)) {
    throw new Error(
      `Unsupported COINBASE_NETWORK value: ${value}. Expected one of ${supportedNetworks.join(", ")}`
    );
  }

  return normalized as CoinbaseNetwork;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): SentinelConfig {
  const hederaNetwork =
    env.HEDERA_NETWORK === "mainnet" ? "mainnet" : "testnet";
  const circleEnvironment =
    env.CIRCLE_ENVIRONMENT === "production" ? "production" : "sandbox";
  const transport = parseTransport(env.SENTINEL_TRANSPORT);
  const provider = parseProvider(env.SENTINEL_PROVIDER);
  const httpAuthMode = parseHttpAuthMode(env.SENTINEL_HTTP_AUTH_MODE);

  const config: SentinelConfig = {
    defaultTenantId: env.SENTINEL_DEFAULT_TENANT_ID ?? "default",
    transport,
    provider,
    redisUrl: env.REDIS_URL ?? "redis://127.0.0.1:6379",
    controlPlaneDbPath: env.SENTINEL_DB_PATH ?? ".sentinel/control-plane.sqlite",
    httpHost: env.SENTINEL_HTTP_HOST ?? "127.0.0.1",
    httpPort: parsePort(env.SENTINEL_HTTP_PORT, 3000),
    httpAuthMode,
    httpBearerToken: env.SENTINEL_HTTP_BEARER_TOKEN,
    hederaNetwork,
    hederaOperatorId: requireEnv("HEDERA_OPERATOR_ID", env),
    hederaOperatorKey: requireEnv("HEDERA_OPERATOR_KEY", env),
    hederaTopicId: requireEnv("HEDERA_TOPIC_ID", env),
    hederaMirrorNodeUrl:
      env.HEDERA_MIRROR_NODE_URL ?? getDefaultMirrorNodeUrl(hederaNetwork),
    circleApiKey: env.CIRCLE_API_KEY,
    circleEnvironment,
    circleWalletId: env.CIRCLE_WALLET_ID,
    circleChain: parseCircleChain(env.CIRCLE_CHAIN ?? "ETH"),
    coinbaseApiKeyId: env.COINBASE_API_KEY_ID,
    coinbaseApiKeySecret: env.COINBASE_API_KEY_SECRET,
    coinbaseWalletSecret: env.COINBASE_WALLET_SECRET,
    coinbaseBasePath: env.COINBASE_BASE_PATH,
    coinbaseSourceAddress: env.COINBASE_SOURCE_ADDRESS,
    coinbaseNetwork: parseCoinbaseNetwork(env.COINBASE_NETWORK),
    coinbaseUsdcContractAddress: env.COINBASE_USDC_CONTRACT_ADDRESS
  };

  if (provider === "circle") {
    config.circleApiKey = requireEnv("CIRCLE_API_KEY", env);
    config.circleWalletId = requireEnv("CIRCLE_WALLET_ID", env);
  }

  if (provider === "coinbase") {
    config.coinbaseApiKeyId = requireEnv("COINBASE_API_KEY_ID", env);
    config.coinbaseApiKeySecret = requireEnv("COINBASE_API_KEY_SECRET", env);
    config.coinbaseWalletSecret = requireEnv("COINBASE_WALLET_SECRET", env);
    config.coinbaseSourceAddress = requireEnv("COINBASE_SOURCE_ADDRESS", env);
    config.coinbaseUsdcContractAddress = requireEnv(
      "COINBASE_USDC_CONTRACT_ADDRESS",
      env
    );
  }

  if (httpAuthMode === "bearer") {
    config.httpBearerToken = requireEnv("SENTINEL_HTTP_BEARER_TOKEN", env);
  }

  return config;
}
