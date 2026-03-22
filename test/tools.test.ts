import { describe, expect, it, vi } from "vitest";

import { handleGuardedRefund, handleGuardedTransfer } from "../src/tools.js";

describe("guarded tool handlers", () => {
  it("returns PENDING for guarded_transfer and logs the request", () => {
    const logger = { info: vi.fn() };

    const result = handleGuardedTransfer(logger, {
      requestId: "req_123",
      amount: 1500,
      currency: "USD",
      sourceAccountId: "acct_src",
      destinationAccountId: "acct_dest",
      memo: "invoice-42"
    });

    expect(result).toEqual({ status: "PENDING" });
    expect(logger.info).toHaveBeenCalledWith("guarded_transfer request received", {
      requestId: "req_123",
      amount: 1500,
      currency: "USD",
      sourceAccountId: "acct_src",
      destinationAccountId: "acct_dest",
      memo: "invoice-42"
    });
  });

  it("returns PENDING for guarded_refund and logs the request", () => {
    const logger = { info: vi.fn() };

    const result = handleGuardedRefund(logger, {
      requestId: "req_456",
      transferId: "tr_123",
      amount: 500,
      currency: "USD",
      reason: "duplicate"
    });

    expect(result).toEqual({ status: "PENDING" });
    expect(logger.info).toHaveBeenCalledWith("guarded_refund request received", {
      requestId: "req_456",
      transferId: "tr_123",
      amount: 500,
      currency: "USD",
      reason: "duplicate"
    });
  });
});
