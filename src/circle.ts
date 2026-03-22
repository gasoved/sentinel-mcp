import {
  Circle,
  CircleEnvironments,
  type Chain,
  MoneyCurrencyEnum,
  type RefundCreationRequest,
  ReversalReason,
  type TransferCreationRequest,
  TransferRequestBlockchainLocationTypeEnum,
  TransferRequestSourceWalletLocationTypeEnum
} from "@circle-fin/circle-sdk";

import {
  BaseTreasuryProvider,
  type ProviderResponse,
  type TreasuryProvider
} from "./provider.js";
import type { GuardedRefundInput, GuardedTransferInput, GuardedOperationStatus } from "./types.js";

function mapTransferStatus(status: string | undefined): GuardedOperationStatus {
  if (status === "complete") {
    return "COMPLETE";
  }

  if (status === "failed") {
    return "FAILED";
  }

  return "PENDING";
}

function formatAmount(amount: number): string {
  return amount.toFixed(2);
}

function mapRefundReason(reason?: string): ReversalReason | undefined {
  if (reason === undefined) {
    return undefined;
  }

  if (Object.values(ReversalReason).includes(reason as ReversalReason)) {
    return reason as ReversalReason;
  }

  return undefined;
}

export class CircleSdkProvider extends BaseTreasuryProvider {
  readonly name = "circle" as const;
  readonly capabilities = new Set([
    "stablecoin_transfer",
    "stablecoin_refund"
  ] as const);

  constructor(
    private readonly circle: Circle,
    private readonly walletId: string,
    private readonly chain: Chain
  ) {
    super();
  }

  async createTransfer(input: GuardedTransferInput): Promise<ProviderResponse> {
    const request: TransferCreationRequest = {
      idempotencyKey: input.idempotency_key,
      source: {
        type: TransferRequestSourceWalletLocationTypeEnum.Wallet,
        id: this.walletId
      },
      destination: {
        type: TransferRequestBlockchainLocationTypeEnum.Blockchain,
        address: input.destination_address,
        chain: this.chain
      },
      amount: {
        amount: formatAmount(input.amount),
        currency: MoneyCurrencyEnum.Usd
      }
    };

    const response = await this.circle.transfers.createTransfer(request);
    const transfer = response.data.data;

    if (transfer === undefined) {
      throw new Error("Circle transfer response did not include transfer data.");
    }

    return {
      provider_reference_id: transfer.id,
      provider_status: transfer.status,
      status: mapTransferStatus(transfer.status),
      provider_metadata: {
        chain: this.chain,
        source_wallet_id: this.walletId
      }
    };
  }

  async createRefund(input: GuardedRefundInput): Promise<ProviderResponse> {
    const request: RefundCreationRequest = {
      idempotencyKey: input.idempotency_key,
      amount: {
        amount: formatAmount(input.amount),
        currency: "USD"
      },
      reason: mapRefundReason(input.reason)
    };

    const response = await this.circle.payments.refundPayment(
      input.transfer_id,
      request
    );
    const refund = response.data.data;

    if (refund === undefined) {
      throw new Error("Circle refund response did not include refund data.");
    }

    return {
      provider_reference_id: refund.id,
      provider_status: refund.status,
      status: mapTransferStatus(refund.status),
      provider_metadata: {
        payment_id: input.transfer_id
      }
    };
  }
}

export function createCircleProvider(config: {
  circleApiKey: string;
  circleEnvironment: "sandbox" | "production";
  circleWalletId: string;
  circleChain: Chain;
}): TreasuryProvider {
  const circle = new Circle(
    config.circleApiKey,
    config.circleEnvironment === "production"
      ? CircleEnvironments.production
      : CircleEnvironments.sandbox
  );

  return new CircleSdkProvider(circle, config.circleWalletId, config.circleChain);
}
