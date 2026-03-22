import { describe, expect, it, vi } from "vitest";

import {
  CircleSdkProvider,
  createCircleProvider
} from "../src/circle.js";
import {
  CoinbaseCdpProvider,
  createCoinbaseProvider
} from "../src/coinbase.js";
import { loadConfig } from "../src/config.js";
import {
  BaseTreasuryProvider,
  UnsupportedProviderCapabilityError
} from "../src/provider.js";
import { createTreasuryProvider } from "../src/providers.js";

describe("provider implementations and config", () => {
  it("loads circle config by default", () => {
    const config = loadConfig({
      HEDERA_OPERATOR_ID: "0.0.1",
      HEDERA_OPERATOR_KEY: "hedera-key",
      HEDERA_TOPIC_ID: "0.0.2",
      CIRCLE_API_KEY: "circle-key",
      CIRCLE_WALLET_ID: "wallet-1",
      CIRCLE_ENVIRONMENT: "production"
    });

    expect(config.provider).toBe("circle");
    expect(config.transport).toBe("stdio");
    expect(config.circleEnvironment).toBe("production");
    expect(config.httpHost).toBe("127.0.0.1");
    expect(config.httpPort).toBe(3000);
    expect(config.httpAuthMode).toBe("disabled");
    expect(config.coinbaseNetwork).toBe("base-sepolia");
  });

  it("loads coinbase config when selected", () => {
    const config = loadConfig({
      SENTINEL_PROVIDER: "coinbase",
      HEDERA_OPERATOR_ID: "0.0.1",
      HEDERA_OPERATOR_KEY: "hedera-key",
      HEDERA_TOPIC_ID: "0.0.2",
      COINBASE_API_KEY_ID: "key-id",
      COINBASE_API_KEY_SECRET: "key-secret",
      COINBASE_WALLET_SECRET: "wallet-secret",
      COINBASE_SOURCE_ADDRESS: "0x1111111111111111111111111111111111111111",
      COINBASE_USDC_CONTRACT_ADDRESS: "0x2222222222222222222222222222222222222222",
      COINBASE_NETWORK: "base"
    });

    expect(config.provider).toBe("coinbase");
    expect(config.coinbaseNetwork).toBe("base");
    expect(config.hederaMirrorNodeUrl).toContain("testnet");
  });

  it("loads HTTP transport config and bearer auth settings", () => {
    const config = loadConfig({
      SENTINEL_TRANSPORT: "http",
      SENTINEL_HTTP_HOST: "0.0.0.0",
      SENTINEL_HTTP_PORT: "8080",
      SENTINEL_HTTP_AUTH_MODE: "bearer",
      SENTINEL_HTTP_BEARER_TOKEN: "secret-token",
      HEDERA_OPERATOR_ID: "0.0.1",
      HEDERA_OPERATOR_KEY: "hedera-key",
      HEDERA_TOPIC_ID: "0.0.2",
      CIRCLE_API_KEY: "circle-key",
      CIRCLE_WALLET_ID: "wallet-1"
    });

    expect(config.transport).toBe("http");
    expect(config.httpHost).toBe("0.0.0.0");
    expect(config.httpPort).toBe(8080);
    expect(config.httpAuthMode).toBe("bearer");
    expect(config.httpBearerToken).toBe("secret-token");
  });

  it("uses mainnet defaults and reports missing required env vars", () => {
    expect(
      loadConfig({
        HEDERA_NETWORK: "mainnet",
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        CIRCLE_API_KEY: "circle-key",
        CIRCLE_WALLET_ID: "wallet-1"
      }).hederaMirrorNodeUrl
    ).toContain("mainnet");

    expect(() =>
      loadConfig({
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2"
      })
    ).toThrow("Missing required environment variable: CIRCLE_API_KEY");
  });

  it("rejects unsupported config values", () => {
    expect(() =>
      loadConfig({
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        CIRCLE_API_KEY: "circle-key",
        CIRCLE_WALLET_ID: "wallet-1",
        CIRCLE_CHAIN: "unknown"
      })
    ).toThrow("Unsupported CIRCLE_CHAIN value");

    expect(() =>
      loadConfig({
        SENTINEL_TRANSPORT: "socket",
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        CIRCLE_API_KEY: "circle-key",
        CIRCLE_WALLET_ID: "wallet-1"
      })
    ).toThrow("Unsupported SENTINEL_TRANSPORT value");

    expect(() =>
      loadConfig({
        SENTINEL_HTTP_PORT: "99999",
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        CIRCLE_API_KEY: "circle-key",
        CIRCLE_WALLET_ID: "wallet-1"
      })
    ).toThrow("Unsupported SENTINEL_HTTP_PORT value");

    expect(() =>
      loadConfig({
        SENTINEL_HTTP_AUTH_MODE: "digest",
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        CIRCLE_API_KEY: "circle-key",
        CIRCLE_WALLET_ID: "wallet-1"
      })
    ).toThrow("Unsupported SENTINEL_HTTP_AUTH_MODE value");

    expect(() =>
      loadConfig({
        SENTINEL_HTTP_AUTH_MODE: "bearer",
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        CIRCLE_API_KEY: "circle-key",
        CIRCLE_WALLET_ID: "wallet-1"
      })
    ).toThrow("Missing required environment variable: SENTINEL_HTTP_BEARER_TOKEN");

    expect(() =>
      loadConfig({
        SENTINEL_PROVIDER: "coinbase",
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        COINBASE_API_KEY_ID: "key-id",
        COINBASE_API_KEY_SECRET: "key-secret",
        COINBASE_WALLET_SECRET: "wallet-secret",
        COINBASE_SOURCE_ADDRESS: "0x1111111111111111111111111111111111111111",
        COINBASE_USDC_CONTRACT_ADDRESS: "0x2222222222222222222222222222222222222222",
        COINBASE_NETWORK: "doge"
      })
    ).toThrow("Unsupported COINBASE_NETWORK value");
  });

  it("maps Circle transfer and refund responses into normalized provider results", async () => {
    const createTransfer = vi.fn().mockResolvedValue({
      data: { data: { id: "transfer_1", status: "complete" } }
    });
    const refundPayment = vi.fn().mockResolvedValue({
      data: { data: { id: "refund_1", status: "failed" } }
    });
    const circle = {
      transfers: {
        createTransfer
      },
      payments: {
        refundPayment
      }
    };
    const provider = new CircleSdkProvider(circle as never, "wallet-1", "ETH");

    const transfer = await provider.createTransfer({
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 12.5,
      idempotency_key: "9a8a1142-3d9f-427d-a246-4db6c95d4692"
    });
    const refund = await provider.createRefund({
      agent_id: "agent-a",
      transfer_id: "payment-1",
      amount: 5,
      idempotency_key: "c797f2bd-7e25-48dd-a3f4-b9153f5f0318",
      reason: "duplicate"
    });

    expect(transfer).toEqual({
      provider_reference_id: "transfer_1",
      provider_status: "complete",
      status: "COMPLETE",
      provider_metadata: {
        chain: "ETH",
        source_wallet_id: "wallet-1"
      }
    });
    expect(refund).toEqual({
      provider_reference_id: "refund_1",
      provider_status: "failed",
      status: "FAILED",
      provider_metadata: {
        payment_id: "payment-1"
      }
    });
    expect(createTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: { amount: "12.50", currency: "USD" }
      })
    );
    expect(refundPayment).toHaveBeenCalledWith(
      "payment-1",
      expect.objectContaining({
        amount: { amount: "5.00", currency: "USD" }
      })
    );
  });

  it("raises provider errors when Circle responses are malformed", async () => {
    const provider = new CircleSdkProvider(
      {
        transfers: { createTransfer: vi.fn().mockResolvedValue({ data: {} }) },
        payments: { refundPayment: vi.fn().mockResolvedValue({ data: {} }) }
      } as never,
      "wallet-1",
      "ETH"
    );

    await expect(
      provider.createTransfer({
        agent_id: "agent-a",
        destination_address: "0x1111111111111111111111111111111111111111",
        amount: 12.5,
        idempotency_key: "9a8a1142-3d9f-427d-a246-4db6c95d4692"
      })
    ).rejects.toThrow("Circle transfer response did not include transfer data.");

    await expect(
      provider.createRefund({
        agent_id: "agent-a",
        transfer_id: "payment-1",
        amount: 5,
        idempotency_key: "c797f2bd-7e25-48dd-a3f4-b9153f5f0318"
      })
    ).rejects.toThrow("Circle refund response did not include refund data.");
  });

  it("maps Circle pending statuses and ignores unsupported refund reasons", async () => {
    const refundPayment = vi.fn().mockResolvedValue({
      data: { data: { id: "refund_2", status: "pending" } }
    });
    const provider = new CircleSdkProvider(
      {
        transfers: {
          createTransfer: vi.fn().mockResolvedValue({
            data: { data: { id: "transfer_2", status: "queued" } }
          })
        },
        payments: { refundPayment }
      } as never,
      "wallet-1",
      "ETH"
    );

    const transfer = await provider.createTransfer({
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 1,
      idempotency_key: "f7cf6380-faa0-4d72-ad48-9fd3802664af"
    });
    const refund = await provider.createRefund({
      agent_id: "agent-a",
      transfer_id: "payment-2",
      amount: 1,
      idempotency_key: "2a819480-ca6c-45ae-9347-9b43454353e9",
      reason: "not-supported"
    });

    expect(transfer.status).toBe("PENDING");
    expect(refund.status).toBe("PENDING");
    expect(refundPayment).toHaveBeenCalledWith(
      "payment-2",
      expect.objectContaining({ reason: undefined })
    );
  });

  it("builds an ERC20 transfer transaction for Coinbase CDP", async () => {
    const sendTransaction = vi.fn().mockResolvedValue({
      transactionHash: "0xabc"
    });
    const provider = new CoinbaseCdpProvider(
      { evm: { sendTransaction } } as never,
      "base-sepolia",
      "0x1111111111111111111111111111111111111111",
      "0x2222222222222222222222222222222222222222"
    );

    const result = await provider.createTransfer({
      agent_id: "agent-a",
      destination_address: "0x3333333333333333333333333333333333333333",
      amount: 4.25,
      idempotency_key: "ad11a8cc-f91f-4f69-8590-52149795ba67"
    });

    expect(result).toEqual({
      provider_reference_id: "0xabc",
      provider_status: "broadcasted",
      status: "PENDING",
      provider_metadata: {
        asset: "USDC",
        network: "base-sepolia",
        source_address: "0x1111111111111111111111111111111111111111",
        token_contract: "0x2222222222222222222222222222222222222222"
      }
    });
    expect(sendTransaction).toHaveBeenCalledTimes(1);
    expect(sendTransaction.mock.calls[0]?.[0]).toMatchObject({
      address: "0x1111111111111111111111111111111111111111",
      network: "base-sepolia",
      idempotencyKey: "ad11a8cc-f91f-4f69-8590-52149795ba67"
    });
  });

  it("rejects invalid Coinbase addresses and unsupported refunds", async () => {
    expect(
      () =>
        new CoinbaseCdpProvider(
          { evm: { sendTransaction: vi.fn() } } as never,
          "base",
          "invalid",
          "0x2222222222222222222222222222222222222222"
        )
    ).toThrow("COINBASE_SOURCE_ADDRESS must be a valid EVM address.");

    const provider = new CoinbaseCdpProvider(
      { evm: { sendTransaction: vi.fn() } } as never,
      "base",
      "0x1111111111111111111111111111111111111111",
      "0x2222222222222222222222222222222222222222"
    );

    await expect(
      provider.createRefund({
        agent_id: "agent-a",
        transfer_id: "payment-1",
        amount: 1,
        idempotency_key: "c797f2bd-7e25-48dd-a3f4-b9153f5f0318"
      })
    ).rejects.toBeInstanceOf(UnsupportedProviderCapabilityError);
  });

  it("supports capability checks through the base provider", async () => {
    class TestProvider extends BaseTreasuryProvider {
      readonly name = "circle" as const;
      readonly capabilities = new Set(["stablecoin_transfer"] as const);

      async createTransfer() {
        return {
          provider_reference_id: "id",
          provider_status: "pending",
          status: "PENDING" as const
        };
      }
    }

    const provider = new TestProvider();

    expect(provider.supports("stablecoin_transfer")).toBe(true);
    expect(provider.supports("stablecoin_refund")).toBe(false);
    await expect(
      provider.createRefund({
        agent_id: "agent-a",
        transfer_id: "payment-1",
        amount: 1,
        idempotency_key: "c797f2bd-7e25-48dd-a3f4-b9153f5f0318"
      })
    ).rejects.toBeInstanceOf(UnsupportedProviderCapabilityError);
  });

  it("creates provider instances from the selected config", () => {
    const circleProvider = createTreasuryProvider(
      loadConfig({
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        CIRCLE_API_KEY: "circle-key",
        CIRCLE_WALLET_ID: "wallet-1"
      })
    );
    const coinbaseProvider = createTreasuryProvider(
      loadConfig({
        SENTINEL_PROVIDER: "coinbase",
        HEDERA_OPERATOR_ID: "0.0.1",
        HEDERA_OPERATOR_KEY: "hedera-key",
        HEDERA_TOPIC_ID: "0.0.2",
        COINBASE_API_KEY_ID: "key-id",
        COINBASE_API_KEY_SECRET: "key-secret",
        COINBASE_WALLET_SECRET: "wallet-secret",
        COINBASE_SOURCE_ADDRESS: "0x1111111111111111111111111111111111111111",
        COINBASE_USDC_CONTRACT_ADDRESS: "0x2222222222222222222222222222222222222222"
      })
    );

    expect(circleProvider.name).toBe("circle");
    expect(coinbaseProvider.name).toBe("coinbase");
  });

  it("exposes factory helpers for direct provider construction", () => {
    expect(
      createCircleProvider({
        circleApiKey: "circle-key",
        circleEnvironment: "production",
        circleWalletId: "wallet-1",
        circleChain: "ETH"
      }).name
    ).toBe("circle");
    expect(
      createCoinbaseProvider({
        coinbaseApiKeyId: "key-id",
        coinbaseApiKeySecret: "key-secret",
        coinbaseWalletSecret: "wallet-secret",
        coinbaseSourceAddress: "0x1111111111111111111111111111111111111111",
        coinbaseNetwork: "base-sepolia",
        coinbaseUsdcContractAddress: "0x2222222222222222222222222222222222222222"
      }).name
    ).toBe("coinbase");
  });
});
