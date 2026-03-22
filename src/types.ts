export type ToolName = "guarded_transfer" | "guarded_refund";
export type ProviderName = "circle" | "coinbase";
export type ProviderCapability =
  | "stablecoin_transfer"
  | "stablecoin_refund"
  | "wallet_balance"
  | "transaction_status";

export type GuardedOperationStatus = "PENDING" | "COMPLETE" | "FAILED";

export type GuardedOperationErrorCode =
  | "IDEMPOTENCY_CONFLICT"
  | "BUDGET_EXCEEDED"
  | "RATE_LIMITED"
  | "POLICY_VIOLATION"
  | "APPROVAL_REQUIRED"
  | "INVALID_REQUEST"
  | "INVALID_DESTINATION"
  | "PROVIDER_ERROR"
  | "AUDIT_FAILURE"
  | "UNSUPPORTED_CAPABILITY";

export interface GuardedTransferInput {
  tenant_id?: string;
  agent_id: string;
  destination_address: string;
  amount: number;
  idempotency_key: string;
  memo?: string;
}

export interface GuardedRefundInput {
  tenant_id?: string;
  agent_id: string;
  transfer_id: string;
  amount: number;
  idempotency_key: string;
  reason?: string;
}

export interface GuardedOperationResult {
  [key: string]: unknown;
  status: GuardedOperationStatus;
  tenant_id: string;
  provider: ProviderName;
  provider_status: string;
  provider_reference_id: string;
  idempotency_key: string;
  hedera_consensus_timestamp: string;
  hedera_sequence_number: string;
  provider_metadata?: Record<string, unknown>;
}

export interface GuardedOperationErrorResult {
  [key: string]: unknown;
  error: GuardedOperationErrorCode;
  message: string;
  idempotency_key?: string;
  retryable?: boolean;
}

export type GuardedOperationResponse =
  | GuardedOperationResult
  | GuardedOperationErrorResult;

export interface HederaAuditRecord {
  tool: ToolName;
  tenant_id: string;
  agent_id: string;
  idempotency_key: string;
  intent_hash: string;
  hedera_consensus_timestamp: string;
  hedera_sequence_number: string;
}

export interface GuardrailStatus {
  tenant_id: string;
  agent_id: string;
  daily_spent: number;
  daily_remaining: number;
  transactions_last_minute: number;
  recent_audits: HederaAuditRecord[];
}
