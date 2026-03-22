import type {
  GuardedOperationStatus,
  GuardedRefundInput,
  GuardedTransferInput,
  ProviderCapability,
  ProviderName
} from "./types.js";

export class UnsupportedProviderCapabilityError extends Error {
  constructor(
    readonly provider: ProviderName,
    readonly capability: ProviderCapability
  ) {
    super(`Provider "${provider}" does not support capability "${capability}".`);
    this.name = "UnsupportedProviderCapabilityError";
  }
}

export interface ProviderResponse {
  provider_reference_id: string;
  provider_status: string;
  status: GuardedOperationStatus;
  provider_metadata?: Record<string, unknown>;
}

export interface TreasuryProvider {
  readonly name: ProviderName;
  readonly capabilities: ReadonlySet<ProviderCapability>;
  supports(capability: ProviderCapability): boolean;
  createTransfer(input: GuardedTransferInput): Promise<ProviderResponse>;
  createRefund(input: GuardedRefundInput): Promise<ProviderResponse>;
}

export abstract class BaseTreasuryProvider implements TreasuryProvider {
  abstract readonly name: ProviderName;
  abstract readonly capabilities: ReadonlySet<ProviderCapability>;

  supports(capability: ProviderCapability): boolean {
    return this.capabilities.has(capability);
  }

  async createRefund(_input: GuardedRefundInput): Promise<ProviderResponse> {
    throw new UnsupportedProviderCapabilityError(
      this.name,
      "stablecoin_refund"
    );
  }

  abstract createTransfer(input: GuardedTransferInput): Promise<ProviderResponse>;
}
