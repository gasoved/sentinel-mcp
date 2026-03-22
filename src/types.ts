export type ToolName = "guarded_transfer" | "guarded_refund";

export type GuardedOperationStatus = "PENDING" | "COMPLETE" | "FAILED";

export type GuardedOperationErrorCode =
  | "IDEMPOTENCY_CONFLICT"
  | "BUDGET_EXCEEDED"
  | "RATE_LIMITED"
  | "INVALID_DESTINATION"
  | "PROVIDER_ERROR"
  | "AUDIT_FAILURE";

export interface GuardedTransferInput {
  agent_id: string;
  destination_address: string;
  amount: number;
  idempotency_key: string;
  memo?: string;
}

export interface GuardedRefundInput {
  agent_id: string;
  transfer_id: string;
  amount: number;
  idempotency_key: string;
  reason?: string;
}

export interface GuardedOperationResult {
  [key: string]: unknown;
  status: GuardedOperationStatus;
  provider_status: string;
  provider_reference_id: string;
  idempotency_key: string;
  hedera_consensus_timestamp: string;
  hedera_sequence_number: string;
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
  agent_id: string;
  idempotency_key: string;
  intent_hash: string;
  hedera_consensus_timestamp: string;
  hedera_sequence_number: string;
}

export interface GuardrailStatus {
  agent_id: string;
  daily_spent: number;
  daily_remaining: number;
  transactions_last_minute: number;
  recent_audits: HederaAuditRecord[];
}
