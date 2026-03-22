import { describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";

import { MAX_TRANSACTIONS_PER_MINUTE } from "../src/budget.js";
import { createHederaPublisher, hashToolEvent } from "../src/hedera.js";
import { StaticTenantPolicyResolver } from "../src/policy.js";
import {
  guardedRefundSchema,
  guardedTransferSchema,
  handleGuardedRefund,
  handleGuardedTransfer,
  parseGuardedRefundInput,
  parseGuardedTransferInput
} from "../src/tools.js";
import { createToolDependencies } from "./support.js";

describe("guarded tool handlers", () => {
  it("executes a guarded transfer and returns provider and Hedera receipts", async () => {
    const { dependencies } = createToolDependencies();

    const result = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      memo: "invoice-42"
    });

    expect(result).toEqual({
      status: "PENDING",
      tenant_id: "default",
      provider: "circle",
      provider_status: "pending",
      provider_reference_id: "transfer_1",
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
      hedera_sequence_number: "44",
      provider_metadata: { chain: "ETH" }
    });
  });

  it("returns the cached response on duplicate idempotency keys", async () => {
    const { dependencies, treasuryProvider } = createToolDependencies();
    const input = {
      agent_id: "agent-a",
      destination_address: "0x2222222222222222222222222222222222222222",
      amount: 25,
      idempotency_key: "cfe2b99a-3c32-46bf-bc74-fb515c4ea5ef"
    };

    const first = await handleGuardedTransfer(dependencies, input);
    const second = await handleGuardedTransfer(dependencies, input);

    expect(second).toEqual(first);
    expect(dependencies.publishToolEvent).toHaveBeenCalledTimes(1);
    expect(treasuryProvider.createTransfer).toHaveBeenCalledTimes(1);
  });

  it("hits the daily velocity limit on the fifth call", async () => {
    const { dependencies } = createToolDependencies();

    for (const idempotencyKey of [
      "91db7d01-4fe5-4102-994b-8d0c34bcb8bb",
      "22f2bc7c-2468-4cb7-9631-8d32936f6298",
      "db8c7eb6-cb7d-4b8d-b070-a031d05e372f",
      "1dd4ef50-968e-4df1-8222-0c8d7330afcf"
    ]) {
      const response = await handleGuardedTransfer(dependencies, {
        agent_id: "agent-a",
        destination_address: "0x3333333333333333333333333333333333333333",
        amount: 450,
        idempotency_key: idempotencyKey
      });

      expect(response).toMatchObject({ status: "PENDING" });
    }

    const blocked = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x3333333333333333333333333333333333333333",
      amount: 450,
      idempotency_key: "df400991-04c8-44ff-b637-37f0656f6e84"
    });

    expect(blocked).toEqual({
      error: "BUDGET_EXCEEDED",
      message: "Daily velocity limit exceeded.",
      idempotency_key: "df400991-04c8-44ff-b637-37f0656f6e84",
      retryable: false
    });
  });

  it("enforces the per-minute transaction rate limit", async () => {
    const { dependencies } = createToolDependencies();

    for (let index = 0; index < MAX_TRANSACTIONS_PER_MINUTE; index += 1) {
      const response = await handleGuardedRefund(dependencies, {
        agent_id: "agent-rate",
        transfer_id: `pay_${index}`,
        amount: 10,
        idempotency_key: crypto.randomUUID()
      });

      expect(response).toMatchObject({ status: "PENDING" });
    }

    const blockedIdempotencyKey = crypto.randomUUID();
    const blocked = await handleGuardedRefund(dependencies, {
      agent_id: "agent-rate",
      transfer_id: "pay_blocked",
      amount: 10,
      idempotency_key: blockedIdempotencyKey
    });

    expect(blocked).toEqual({
      error: "RATE_LIMITED",
      message: "Per-minute transaction rate limit exceeded.",
      idempotency_key: blockedIdempotencyKey,
      retryable: false
    });
  });

  it("returns INVALID_DESTINATION for malformed destination addresses", () => {
    const result = parseGuardedTransferInput({
      agent_id: "agent-a",
      destination_address: "not-an-address",
      amount: 25,
      idempotency_key: "76337e50-d202-4ad8-a1b7-53e10bebe2cb"
    });

    expect(result).toEqual({
      error: "INVALID_DESTINATION",
      message: "destination_address must be a valid EVM address.",
      idempotency_key: "76337e50-d202-4ad8-a1b7-53e10bebe2cb",
      retryable: false
    });
  });

  it("returns INVALID_REQUEST for malformed refund requests", () => {
    const result = parseGuardedRefundInput({
      agent_id: "agent-a",
      transfer_id: "",
      amount: 25,
      idempotency_key: "76337e50-d202-4ad8-a1b7-53e10bebe2cb"
    });

    expect(result).toEqual({
      error: "INVALID_REQUEST",
      message: "String must contain at least 1 character(s)",
      idempotency_key: "76337e50-d202-4ad8-a1b7-53e10bebe2cb",
      retryable: false
    });
  });

  it("omits idempotency metadata when invalid input is not an object", () => {
    expect(parseGuardedRefundInput("bad-input")).toEqual({
      error: "INVALID_REQUEST",
      message: "Expected object, received string",
      idempotency_key: undefined,
      retryable: false
    });
  });

  it("returns INVALID_REQUEST for malformed transfer requests", () => {
    const result = parseGuardedTransferInput({
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 0,
      idempotency_key: "76337e50-d202-4ad8-a1b7-53e10bebe2cb"
    });

    expect(result).toEqual({
      error: "INVALID_REQUEST",
      message: "Number must be greater than or equal to 0.01",
      idempotency_key: "76337e50-d202-4ad8-a1b7-53e10bebe2cb",
      retryable: false
    });
  });

  it("returns provider errors when provider execution fails", async () => {
    const { dependencies, treasuryProvider } = createToolDependencies();
    vi.mocked(treasuryProvider.createTransfer).mockRejectedValueOnce(
      new Error("Circle exploded")
    );

    const result = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "d49a4f79-a4cc-4878-aa1d-779c26f03f4c"
    });

    expect(result).toEqual({
      error: "PROVIDER_ERROR",
      message: "Circle exploded",
      idempotency_key: "d49a4f79-a4cc-4878-aa1d-779c26f03f4c",
      retryable: false
    });
  });

  it("uses fallback provider and audit error messages for non-Error failures", async () => {
    const { dependencies, treasuryProvider } = createToolDependencies();
    vi.mocked(treasuryProvider.createTransfer).mockRejectedValueOnce(
      "provider broke"
    );

    const providerFailure = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "d6c50bba-cf9a-4903-96b9-1745fb17fc71"
    });

    vi.mocked(dependencies.publishToolEvent).mockRejectedValueOnce("audit broke");

    const auditFailure = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "c6de0a0e-4b0e-4562-8f2f-ac33e5965718"
    });

    expect(providerFailure).toEqual({
      error: "PROVIDER_ERROR",
      message: "Provider execution failed.",
      idempotency_key: "d6c50bba-cf9a-4903-96b9-1745fb17fc71",
      retryable: false
    });
    expect(auditFailure).toEqual({
      error: "AUDIT_FAILURE",
      message: "Audit execution failed.",
      idempotency_key: "c6de0a0e-4b0e-4562-8f2f-ac33e5965718",
      retryable: false
    });
  });

  it("returns audit errors when Hedera publishing fails", async () => {
    const { dependencies } = createToolDependencies();
    vi.mocked(dependencies.publishToolEvent).mockRejectedValueOnce(
      new Error("HCS unavailable")
    );

    const result = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "51d354f6-0317-45ea-8fd6-5762dca0a5fc"
    });

    expect(result).toEqual({
      error: "AUDIT_FAILURE",
      message: "HCS unavailable",
      idempotency_key: "51d354f6-0317-45ea-8fd6-5762dca0a5fc",
      retryable: false
    });
  });

  it("returns unsupported capability when provider does not support refunds", async () => {
    const { dependencies, treasuryProvider } = createToolDependencies();
    Object.assign(treasuryProvider, {
      name: "coinbase",
      capabilities: new Set(["stablecoin_transfer"])
    });
    vi.mocked(treasuryProvider.supports).mockImplementation(
      (capability: string) => capability === "stablecoin_transfer"
    );

    const result = await handleGuardedRefund(dependencies, {
      agent_id: "agent-a",
      transfer_id: "payment_1",
      amount: 10,
      idempotency_key: "cae99289-b425-44bc-90f0-e55cae1d92a9"
    });

    expect(result).toEqual({
      error: "UNSUPPORTED_CAPABILITY",
      message: 'Provider "coinbase" does not support guarded refunds.',
      idempotency_key: "cae99289-b425-44bc-90f0-e55cae1d92a9",
      retryable: false
    });
  });

  it("returns POLICY_VIOLATION when tenant policy disallows the resolved provider for transfers", async () => {
    const policyResolver = new StaticTenantPolicyResolver(
      undefined,
      new Map([["default", { allowedProviders: ["circle"] }]])
    );
    const { dependencies, treasuryProvider } = createToolDependencies(
      1_700_000_000_000,
      policyResolver
    );
    const beginRequestSpy = vi.spyOn(dependencies.guardrails, "beginRequest");
    Object.assign(treasuryProvider, {
      name: "coinbase",
      capabilities: new Set(["stablecoin_transfer"])
    });
    vi.mocked(dependencies.treasuryProviders.resolve).mockResolvedValueOnce(
      treasuryProvider
    );

    const result = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "f062bc6b-8c5b-47b0-a5bb-974df8463670"
    });

    expect(result).toEqual({
      error: "POLICY_VIOLATION",
      message: 'Tenant "default" does not allow provider "coinbase".',
      idempotency_key: "f062bc6b-8c5b-47b0-a5bb-974df8463670",
      retryable: false
    });
    expect(dependencies.publishToolEvent).not.toHaveBeenCalled();
    expect(beginRequestSpy).not.toHaveBeenCalled();
    expect(treasuryProvider.createTransfer).not.toHaveBeenCalled();
  });

  it("returns POLICY_VIOLATION when tenant policy disallows the resolved provider for refunds", async () => {
    const policyResolver = new StaticTenantPolicyResolver(
      undefined,
      new Map([["default", { allowedProviders: ["circle"] }]])
    );
    const { dependencies, treasuryProvider } = createToolDependencies(
      1_700_000_000_000,
      policyResolver
    );
    const beginRequestSpy = vi.spyOn(dependencies.guardrails, "beginRequest");
    Object.assign(treasuryProvider, {
      name: "coinbase",
      capabilities: new Set(["stablecoin_transfer", "stablecoin_refund"])
    });
    vi.mocked(dependencies.treasuryProviders.resolve).mockResolvedValueOnce(
      treasuryProvider
    );

    const result = await handleGuardedRefund(dependencies, {
      agent_id: "agent-a",
      transfer_id: "payment_1",
      amount: 10,
      idempotency_key: "efacaa1e-e97b-4d51-a0f3-8d1b3289bcc0"
    });

    expect(result).toEqual({
      error: "POLICY_VIOLATION",
      message: 'Tenant "default" does not allow provider "coinbase".',
      idempotency_key: "efacaa1e-e97b-4d51-a0f3-8d1b3289bcc0",
      retryable: false
    });
    expect(dependencies.publishToolEvent).not.toHaveBeenCalled();
    expect(beginRequestSpy).not.toHaveBeenCalled();
    expect(treasuryProvider.createRefund).not.toHaveBeenCalled();
  });

  it("returns APPROVAL_REQUIRED when a transfer exceeds the tenant approval threshold", async () => {
    const policyResolver = new StaticTenantPolicyResolver(
      undefined,
      new Map([["default", { approvalThreshold: 20 }]])
    );
    const { dependencies, treasuryProvider } = createToolDependencies(
      1_700_000_000_000,
      policyResolver
    );
    const beginRequestSpy = vi.spyOn(dependencies.guardrails, "beginRequest");

    const result = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "a1b6ea11-31ef-4e07-bf98-09f4316c034d"
    });

    expect(result).toEqual({
      error: "APPROVAL_REQUIRED",
      message:
        'Transaction amount exceeds the approval threshold for tenant "default".',
      idempotency_key: "a1b6ea11-31ef-4e07-bf98-09f4316c034d",
      retryable: false
    });
    expect(beginRequestSpy).not.toHaveBeenCalled();
    expect(dependencies.publishToolEvent).not.toHaveBeenCalled();
    expect(treasuryProvider.createTransfer).not.toHaveBeenCalled();
  });

  it("returns APPROVAL_REQUIRED when a refund exceeds the tenant approval threshold", async () => {
    const policyResolver = new StaticTenantPolicyResolver(
      undefined,
      new Map([["default", { approvalThreshold: 20 }]])
    );
    const { dependencies, treasuryProvider } = createToolDependencies(
      1_700_000_000_000,
      policyResolver
    );
    const beginRequestSpy = vi.spyOn(dependencies.guardrails, "beginRequest");

    const result = await handleGuardedRefund(dependencies, {
      agent_id: "agent-a",
      transfer_id: "payment_1",
      amount: 25,
      idempotency_key: "4adac3c8-46c3-433d-bf85-a4fe1fcb89e6"
    });

    expect(result).toEqual({
      error: "APPROVAL_REQUIRED",
      message:
        'Transaction amount exceeds the approval threshold for tenant "default".',
      idempotency_key: "4adac3c8-46c3-433d-bf85-a4fe1fcb89e6",
      retryable: false
    });
    expect(beginRequestSpy).not.toHaveBeenCalled();
    expect(dependencies.publishToolEvent).not.toHaveBeenCalled();
    expect(treasuryProvider.createRefund).not.toHaveBeenCalled();
  });

  it("returns unsupported capability when provider does not support transfers", async () => {
    const { dependencies, treasuryProvider } = createToolDependencies();
    Object.assign(treasuryProvider, {
      name: "coinbase",
      capabilities: new Set()
    });
    vi.mocked(treasuryProvider.supports).mockReturnValue(false);

    const result = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "4ad89a98-bf56-4946-8c89-c29a3c6c092b"
    });

    expect(result).toEqual({
      error: "UNSUPPORTED_CAPABILITY",
      message: 'Provider "coinbase" does not support guarded transfers.',
      idempotency_key: "4ad89a98-bf56-4946-8c89-c29a3c6c092b",
      retryable: false
    });
  });

  it("rethrows unexpected parser failures", () => {
    const transferParse = vi
      .spyOn(guardedTransferSchema, "parse")
      .mockImplementationOnce(() => {
        throw new Error("unexpected transfer parser failure");
      });
    const refundParse = vi
      .spyOn(guardedRefundSchema, "parse")
      .mockImplementationOnce(() => {
        throw new Error("unexpected refund parser failure");
      });

    expect(() => parseGuardedTransferInput({})).toThrow(
      "unexpected transfer parser failure"
    );
    expect(() => parseGuardedRefundInput({})).toThrow(
      "unexpected refund parser failure"
    );

    transferParse.mockRestore();
    refundParse.mockRestore();
  });

  it("uses fallback validation messages when zod errors have no issues", () => {
    const transferParse = vi
      .spyOn(guardedTransferSchema, "parse")
      .mockImplementationOnce(() => {
        throw new ZodError([]);
      });
    const refundParse = vi
      .spyOn(guardedRefundSchema, "parse")
      .mockImplementationOnce(() => {
        throw new ZodError([]);
      });

    expect(parseGuardedTransferInput({})).toEqual({
      error: "INVALID_REQUEST",
      message: "Invalid transfer request.",
      idempotency_key: undefined,
      retryable: false
    });
    expect(parseGuardedRefundInput({})).toEqual({
      error: "INVALID_REQUEST",
      message: "Invalid refund request.",
      idempotency_key: undefined,
      retryable: false
    });

    transferParse.mockRestore();
    refundParse.mockRestore();
  });

  it("hashes the canonical Hedera payload and returns the receipt metadata", async () => {
    const submitIntent = vi.fn().mockResolvedValue({
      intent_hash: "intent_hash",
      hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
      hedera_sequence_number: "77"
    });
    const publishToolEvent = createHederaPublisher({ submitIntent });
    const payload = {
      tenant_id: "default",
      agent_id: "agent-a",
      tool: "guarded_transfer" as const,
      amount: 12.5,
      destination: "0x4444444444444444444444444444444444444444",
      idempotency_key: "1f97c09a-701f-498e-b0f9-7f87cdcb72da",
      timestamp: "2026-03-22T08:00:00.000Z"
    };

    const result = await publishToolEvent(payload);

    expect(result).toEqual({
      intent_hash: "intent_hash",
      hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
      hedera_sequence_number: "77"
    });
    expect(hashToolEvent(payload)).toHaveLength(64);
    expect(submitIntent).toHaveBeenCalledWith(payload);
  });
});
