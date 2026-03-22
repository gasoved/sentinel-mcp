import { Chain } from "@circle-fin/circle-sdk";

export interface SentinelConfig {
  redisUrl: string;
  hederaNetwork: "testnet" | "mainnet";
  hederaOperatorId: string;
  hederaOperatorKey: string;
  hederaTopicId: string;
  hederaMirrorNodeUrl: string;
  circleApiKey: string;
  circleEnvironment: "sandbox" | "production";
  circleWalletId: string;
  circleChain: Chain;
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

function parseCircleChain(value: string): Chain {
  const normalized = value.toUpperCase();

  if (!Object.values(Chain).includes(normalized as Chain)) {
    throw new Error(
      `Unsupported CIRCLE_CHAIN value: ${value}. Expected one of ${Object.values(Chain).join(", ")}`
    );
  }

  return normalized as Chain;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): SentinelConfig {
  const hederaNetwork =
    env.HEDERA_NETWORK === "mainnet" ? "mainnet" : "testnet";
  const circleEnvironment =
    env.CIRCLE_ENVIRONMENT === "production" ? "production" : "sandbox";

  return {
    redisUrl: env.REDIS_URL ?? "redis://127.0.0.1:6379",
    hederaNetwork,
    hederaOperatorId: requireEnv("HEDERA_OPERATOR_ID", env),
    hederaOperatorKey: requireEnv("HEDERA_OPERATOR_KEY", env),
    hederaTopicId: requireEnv("HEDERA_TOPIC_ID", env),
    hederaMirrorNodeUrl:
      env.HEDERA_MIRROR_NODE_URL ?? getDefaultMirrorNodeUrl(hederaNetwork),
    circleApiKey: requireEnv("CIRCLE_API_KEY", env),
    circleEnvironment,
    circleWalletId: requireEnv("CIRCLE_WALLET_ID", env),
    circleChain: parseCircleChain(env.CIRCLE_CHAIN ?? "ETH")
  };
}
