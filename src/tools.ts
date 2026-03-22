import { z } from "zod";

import type {
  GuardedOperationErrorResult,
  GuardedOperationResult,
  GuardedRefundInput,
  GuardedTransferInput
} from "./types.js";
import type { Logger } from "./logger.js";
import type { CheckBudget } from "./budget.js";
import type { PublishToolEvent } from "./hedera.js";

export const guardedTransferSchema = z.object({
  requestId: z.string().min(1),
  amount: z.number().positive(),
  currency: z.string().min(3).max(3),
  sourceAccountId: z.string().min(1),
  destinationAccountId: z.string().min(1),
  memo: z.string().min(1).optional()
});

export const guardedRefundSchema = z.object({
  requestId: z.string().min(1),
  transferId: z.string().min(1),
  amount: z.number().positive(),
  currency: z.string().min(3).max(3),
  reason: z.string().min(1).optional()
});

export interface ToolDependencies {
  logger: Logger;
  checkBudget: CheckBudget;
  publishToolEvent: PublishToolEvent;
}

export async function handleGuardedTransfer(
  dependencies: ToolDependencies,
  input: GuardedTransferInput
): Promise<GuardedOperationResult | GuardedOperationErrorResult> {
  dependencies.logger.info("guarded_transfer request received", input);
  const budgetError = await dependencies.checkBudget(input.amount);

  if (budgetError !== null) {
    return budgetError;
  }

  const hederaSequenceNumber = await dependencies.publishToolEvent({
    toolName: "guarded_transfer",
    amount: input.amount,
    requestId: input.requestId
  });

  return { status: "PENDING", hederaSequenceNumber };
}

export async function handleGuardedRefund(
  dependencies: ToolDependencies,
  input: GuardedRefundInput
): Promise<GuardedOperationResult | GuardedOperationErrorResult> {
  dependencies.logger.info("guarded_refund request received", input);
  const budgetError = await dependencies.checkBudget(input.amount);

  if (budgetError !== null) {
    return budgetError;
  }

  const hederaSequenceNumber = await dependencies.publishToolEvent({
    toolName: "guarded_refund",
    amount: input.amount,
    requestId: input.requestId
  });

  return { status: "PENDING", hederaSequenceNumber };
}
