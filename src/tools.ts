import { z } from "zod";

import type {
  GuardedOperationResult,
  GuardedRefundInput,
  GuardedTransferInput
} from "./types.js";
import type { Logger } from "./logger.js";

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

export function handleGuardedTransfer(
  logger: Logger,
  input: GuardedTransferInput
): GuardedOperationResult {
  logger.info("guarded_transfer request received", input);

  return { status: "PENDING" };
}

export function handleGuardedRefund(
  logger: Logger,
  input: GuardedRefundInput
): GuardedOperationResult {
  logger.info("guarded_refund request received", input);

  return { status: "PENDING" };
}
