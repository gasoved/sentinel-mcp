import { createCircleProvider } from "./circle.js";
import { createCoinbaseProvider } from "./coinbase.js";
import type { SentinelConfig } from "./config.js";
import type { TreasuryProvider } from "./provider.js";

export function createTreasuryProvider(config: SentinelConfig): TreasuryProvider {
  if (config.provider === "coinbase") {
    return createCoinbaseProvider({
      coinbaseApiKeyId: config.coinbaseApiKeyId!,
      coinbaseApiKeySecret: config.coinbaseApiKeySecret!,
      coinbaseWalletSecret: config.coinbaseWalletSecret!,
      coinbaseBasePath: config.coinbaseBasePath,
      coinbaseSourceAddress: config.coinbaseSourceAddress!,
      coinbaseNetwork: config.coinbaseNetwork,
      coinbaseUsdcContractAddress: config.coinbaseUsdcContractAddress!
    });
  }

  return createCircleProvider({
    circleApiKey: config.circleApiKey!,
    circleEnvironment: config.circleEnvironment,
    circleWalletId: config.circleWalletId!,
    circleChain: config.circleChain
  });
}
