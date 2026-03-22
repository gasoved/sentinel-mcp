import { CdpClient, parseUnits } from "@coinbase/cdp-sdk";
import { encodeFunctionData, erc20Abi, type Address } from "viem";

import {
  BaseTreasuryProvider,
  type ProviderResponse,
  type TreasuryProvider
} from "./provider.js";
import type { GuardedTransferInput } from "./types.js";

type CoinbaseNetwork =
  | "base"
  | "base-sepolia"
  | "ethereum"
  | "ethereum-sepolia"
  | "avalanche"
  | "polygon"
  | "optimism"
  | "arbitrum";

export interface CoinbaseProviderConfig {
  coinbaseApiKeyId: string;
  coinbaseApiKeySecret: string;
  coinbaseWalletSecret: string;
  coinbaseBasePath?: string;
  coinbaseSourceAddress: string;
  coinbaseNetwork: CoinbaseNetwork;
  coinbaseUsdcContractAddress: string;
}

function normalizeAddress(value: string, fieldName: string): Address {
  if (!/^0x[a-fA-F0-9]{40}$/.test(value)) {
    throw new Error(`${fieldName} must be a valid EVM address.`);
  }

  return value as Address;
}

export class CoinbaseCdpProvider extends BaseTreasuryProvider {
  readonly name = "coinbase" as const;
  readonly capabilities = new Set(["stablecoin_transfer"] as const);
  private readonly sourceAddress: Address;
  private readonly usdcContractAddress: Address;

  constructor(
    private readonly cdp: Pick<CdpClient, "evm">,
    private readonly network: CoinbaseNetwork,
    sourceAddress: string,
    usdcContractAddress: string
  ) {
    super();
    this.sourceAddress = normalizeAddress(sourceAddress, "COINBASE_SOURCE_ADDRESS");
    this.usdcContractAddress = normalizeAddress(
      usdcContractAddress,
      "COINBASE_USDC_CONTRACT_ADDRESS"
    );
  }

  async createTransfer(input: GuardedTransferInput): Promise<ProviderResponse> {
    const amount = parseUnits(input.amount.toFixed(2), 6);
    const transaction = {
      to: this.usdcContractAddress,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [normalizeAddress(input.destination_address, "destination_address"), amount]
      }),
      value: 0n
    };
    const result = await this.cdp.evm.sendTransaction({
      address: this.sourceAddress,
      network: this.network,
      transaction,
      idempotencyKey: input.idempotency_key
    });

    return {
      provider_reference_id: result.transactionHash,
      provider_status: "broadcasted",
      status: "PENDING",
      provider_metadata: {
        asset: "USDC",
        network: this.network,
        source_address: this.sourceAddress,
        token_contract: this.usdcContractAddress
      }
    };
  }
}

export function createCoinbaseProvider(
  config: CoinbaseProviderConfig
): TreasuryProvider {
  return new CoinbaseCdpProvider(
    new CdpClient({
      apiKeyId: config.coinbaseApiKeyId,
      apiKeySecret: config.coinbaseApiKeySecret,
      walletSecret: config.coinbaseWalletSecret,
      basePath: config.coinbaseBasePath
    }),
    config.coinbaseNetwork,
    config.coinbaseSourceAddress,
    config.coinbaseUsdcContractAddress
  );
}
