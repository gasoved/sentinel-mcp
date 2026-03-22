export type GuardedOperationStatus = "PENDING";
export type GuardedOperationErrorCode = "BUDGET_EXCEEDED";

export interface GuardedTransferInput {
  requestId: string;
  amount: number;
  currency: string;
  sourceAccountId: string;
  destinationAccountId: string;
  memo?: string;
}

export interface GuardedRefundInput {
  requestId: string;
  transferId: string;
  amount: number;
  currency: string;
  reason?: string;
}

export interface GuardedOperationResult {
  [key: string]: unknown;
  status: GuardedOperationStatus;
  hederaSequenceNumber: string;
}

export interface GuardedOperationErrorResult {
  [key: string]: unknown;
  error: GuardedOperationErrorCode;
}
