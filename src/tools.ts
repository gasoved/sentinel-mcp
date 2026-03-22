import { ZodError, z } from "zod";

import type { GuardrailService } from "./budget.js";
import type { PublishToolEvent } from "./hedera.js";
import { toAuditRecord } from "./hedera.js";
import type { Logger } from "./logger.js";
import type { TreasuryProvider } from "./provider.js";
import type {
  GuardedOperationErrorResult,
  GuardedOperationResponse,
  GuardedOperationResult,
  GuardedRefundInput,
  GuardedTransferInput,
  ToolName
} from "./types.js";

const destinationAddressPattern = /^0x[a-fA-F0-9]{40}$/;

export const guardedTransferSchema = z.object({
  agent_id: z.string().min(1),
  destination_address: z.string().regex(destinationAddressPattern),
  amount: z.number().min(0.01),
  idempotency_key: z.string().uuid(),
  memo: z.string().max(100).optional()
});

export const guardedRefundSchema = z.object({
  agent_id: z.string().min(1),
  transfer_id: z.string().min(1),
  amount: z.number().min(0.01),
  idempotency_key: z.string().uuid(),
  reason: z.string().max(100).optional()
});

export interface ToolDependencies {
  logger: Logger;
  guardrails: GuardrailService;
  publishToolEvent: PublishToolEvent;
  treasuryProvider: TreasuryProvider;
  now: () => Date;
}

function invalidDestinationResponse(
  idempotencyKey: string | undefined,
  message: string
): GuardedOperationErrorResult {
  return {
    error: "INVALID_DESTINATION",
    message,
    idempotency_key: idempotencyKey,
    retryable: false
  };
}

function invalidRequestResponse(
  idempotencyKey: string | undefined,
  message: string
): GuardedOperationErrorResult {
  return {
    error: "INVALID_REQUEST",
    message,
    idempotency_key: idempotencyKey,
    retryable: false
  };
}

function providerErrorResponse(
  idempotencyKey: string,
  message: string
): GuardedOperationErrorResult {
  return {
    error: "PROVIDER_ERROR",
    message,
    idempotency_key: idempotencyKey,
    retryable: false
  };
}

function auditErrorResponse(
  idempotencyKey: string,
  message: string
): GuardedOperationErrorResult {
  return {
    error: "AUDIT_FAILURE",
    message,
    idempotency_key: idempotencyKey,
    retryable: false
  };
}

function unsupportedCapabilityResponse(
  idempotencyKey: string,
  message: string
): GuardedOperationErrorResult {
  return {
    error: "UNSUPPORTED_CAPABILITY",
    message,
    idempotency_key: idempotencyKey,
    retryable: false
  };
}

function getIdempotencyKey(input: unknown): string | undefined {
  if (typeof input === "object" && input !== null && "idempotency_key" in input) {
    return String((input as Record<string, unknown>).idempotency_key);
  }

  return undefined;
}

async function executeOperation(
  dependencies: ToolDependencies,
  toolName: ToolName,
  input: GuardedTransferInput | GuardedRefundInput,
  executeProvider: () => Promise<{
    provider_reference_id: string;
    provider_status: string;
    status: GuardedOperationResult["status"];
    provider_metadata?: Record<string, unknown>;
  }>,
  auditDestination: string
): Promise<GuardedOperationResponse> {
  dependencies.logger.info(`${toolName} request received`, input);

  const beginResult = await dependencies.guardrails.beginRequest(
    input.agent_id,
    input.idempotency_key,
    input.amount
  );

  if (beginResult.kind === "cached" || beginResult.kind === "rejected") {
    return beginResult.response;
  }

  const auditPayload = {
    agent_id: input.agent_id,
    tool: toolName,
    amount: input.amount,
    destination: auditDestination,
    idempotency_key: input.idempotency_key,
    timestamp: dependencies.now().toISOString()
  } as const;

  try {
    const hederaReceipt = await dependencies.publishToolEvent(auditPayload);

    await dependencies.guardrails.recordAudit(
      input.agent_id,
      toAuditRecord(auditPayload, hederaReceipt)
    );

    let providerResult: Awaited<ReturnType<typeof executeProvider>>;

    try {
      providerResult = await executeProvider();
    } catch (error) {
      const response = providerErrorResponse(
        input.idempotency_key,
        error instanceof Error ? error.message : "Provider execution failed."
      );

      await dependencies.guardrails.completeRequest(
        input.agent_id,
        input.idempotency_key,
        response
      );

      return response;
    }

    const response: GuardedOperationResult = {
      status: providerResult.status,
      provider: dependencies.treasuryProvider.name,
      provider_status: providerResult.provider_status,
      provider_reference_id: providerResult.provider_reference_id,
      idempotency_key: input.idempotency_key,
      hedera_consensus_timestamp: hederaReceipt.hedera_consensus_timestamp,
      hedera_sequence_number: hederaReceipt.hedera_sequence_number,
      provider_metadata: providerResult.provider_metadata
    };

    await dependencies.guardrails.completeRequest(
      input.agent_id,
      input.idempotency_key,
      response
    );

    return response;
  } catch (error) {
    const response = auditErrorResponse(
      input.idempotency_key,
      error instanceof Error ? error.message : "Audit execution failed."
    );

    await dependencies.guardrails.completeRequest(
      input.agent_id,
      input.idempotency_key,
      response
    );

    return response;
  }
}

export function parseGuardedTransferInput(
  input: unknown
): GuardedTransferInput | GuardedOperationErrorResult {
  try {
    return guardedTransferSchema.parse(input) as GuardedTransferInput;
  } catch (error) {
    if (
      error instanceof ZodError &&
      error.issues.some((issue) => issue.path.includes("destination_address"))
    ) {
      return invalidDestinationResponse(
        getIdempotencyKey(input),
        "destination_address must be a valid EVM address."
      );
    }

    if (error instanceof ZodError) {
      return invalidRequestResponse(
        getIdempotencyKey(input),
        error.issues[0]?.message ?? "Invalid transfer request."
      );
    }

    throw error;
  }
}

export function parseGuardedRefundInput(
  input: unknown
): GuardedRefundInput | GuardedOperationErrorResult {
  try {
    return guardedRefundSchema.parse(input) as GuardedRefundInput;
  } catch (error) {
    if (error instanceof ZodError) {
      return invalidRequestResponse(
        getIdempotencyKey(input),
        error.issues[0]?.message ?? "Invalid refund request."
      );
    }

    throw error;
  }
}

export async function handleGuardedTransfer(
  dependencies: ToolDependencies,
  input: GuardedTransferInput
): Promise<GuardedOperationResponse> {
  if (!dependencies.treasuryProvider.supports("stablecoin_transfer")) {
    return unsupportedCapabilityResponse(
      input.idempotency_key,
      `Provider "${dependencies.treasuryProvider.name}" does not support guarded transfers.`
    );
  }

  return executeOperation(
    dependencies,
    "guarded_transfer",
    input,
    async () => dependencies.treasuryProvider.createTransfer(input),
    input.destination_address
  );
}

export async function handleGuardedRefund(
  dependencies: ToolDependencies,
  input: GuardedRefundInput
): Promise<GuardedOperationResponse> {
  if (!dependencies.treasuryProvider.supports("stablecoin_refund")) {
    return unsupportedCapabilityResponse(
      input.idempotency_key,
      `Provider "${dependencies.treasuryProvider.name}" does not support guarded refunds.`
    );
  }

  return executeOperation(
    dependencies,
    "guarded_refund",
    input,
    async () => dependencies.treasuryProvider.createRefund(input),
    input.transfer_id
  );
}
