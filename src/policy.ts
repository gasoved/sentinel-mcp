import type { ProviderName } from "./types.js";

export interface TenantPolicy {
  maxPerTransaction: number;
  maxPerDay: number;
  maxTransactionsPerMinute: number;
  allowedProviders: ProviderName[];
  approvalThreshold: number | null;
}

export const DEFAULT_TENANT_POLICY: TenantPolicy = {
  maxPerTransaction: 500,
  maxPerDay: 2000,
  maxTransactionsPerMinute: 5,
  allowedProviders: ["circle", "coinbase"],
  approvalThreshold: null
};

export interface TenantPolicyStore {
  getPolicy(tenantId: string): Promise<Partial<TenantPolicy> | null>;
}

export interface TenantPolicyResolver {
  resolve(tenantId: string): Promise<TenantPolicy>;
}

export class StaticTenantPolicyResolver implements TenantPolicyResolver {
  constructor(
    private readonly defaultPolicy: TenantPolicy = DEFAULT_TENANT_POLICY,
    private readonly overrides = new Map<string, Partial<TenantPolicy>>()
  ) {}

  async resolve(tenantId: string): Promise<TenantPolicy> {
    return mergePolicy(this.defaultPolicy, this.overrides.get(tenantId));
  }
}

export class StoreBackedTenantPolicyResolver implements TenantPolicyResolver {
  constructor(
    private readonly store: TenantPolicyStore,
    private readonly defaultPolicy: TenantPolicy = DEFAULT_TENANT_POLICY
  ) {}

  async resolve(tenantId: string): Promise<TenantPolicy> {
    return mergePolicy(this.defaultPolicy, await this.store.getPolicy(tenantId));
  }
}

export function mergePolicy(
  basePolicy: TenantPolicy,
  overridePolicy: Partial<TenantPolicy> | null | undefined
): TenantPolicy {
  return {
    maxPerTransaction:
      overridePolicy?.maxPerTransaction ?? basePolicy.maxPerTransaction,
    maxPerDay: overridePolicy?.maxPerDay ?? basePolicy.maxPerDay,
    maxTransactionsPerMinute:
      overridePolicy?.maxTransactionsPerMinute ??
      basePolicy.maxTransactionsPerMinute,
    allowedProviders: overridePolicy?.allowedProviders ?? basePolicy.allowedProviders,
    approvalThreshold:
      overridePolicy?.approvalThreshold ?? basePolicy.approvalThreshold
  };
}
