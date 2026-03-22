import { describe, expect, it, vi } from "vitest";

import { createBudgetChecker } from "../src/budget.js";
import { handleGuardedRefund, handleGuardedTransfer } from "../src/tools.js";

describe("guarded tool handlers", () => {
  it("returns PENDING for guarded_transfer and logs the request", async () => {
    const logger = { info: vi.fn() };
    const checkBudget = vi.fn().mockResolvedValue(null);

    const result = await handleGuardedTransfer({ logger, checkBudget }, {
      requestId: "req_123",
      amount: 1500,
      currency: "USD",
      sourceAccountId: "acct_src",
      destinationAccountId: "acct_dest",
      memo: "invoice-42"
    });

    expect(result).toEqual({ status: "PENDING" });
    expect(checkBudget).toHaveBeenCalledWith(1500);
    expect(logger.info).toHaveBeenCalledWith("guarded_transfer request received", {
      requestId: "req_123",
      amount: 1500,
      currency: "USD",
      sourceAccountId: "acct_src",
      destinationAccountId: "acct_dest",
      memo: "invoice-42"
    });
  });

  it("returns PENDING for guarded_refund and logs the request", async () => {
    const logger = { info: vi.fn() };
    const checkBudget = vi.fn().mockResolvedValue(null);

    const result = await handleGuardedRefund({ logger, checkBudget }, {
      requestId: "req_456",
      transferId: "tr_123",
      amount: 500,
      currency: "USD",
      reason: "duplicate"
    });

    expect(result).toEqual({ status: "PENDING" });
    expect(checkBudget).toHaveBeenCalledWith(500);
    expect(logger.info).toHaveBeenCalledWith("guarded_refund request received", {
      requestId: "req_456",
      transferId: "tr_123",
      amount: 500,
      currency: "USD",
      reason: "duplicate"
    });
  });

  it("returns BUDGET_EXCEEDED when the budget is hit on the third call", async () => {
    let spent = 0;
    const redisClient = {
      eval: vi.fn().mockImplementation(async (_script, { arguments: args }) => {
        const amount = Number(args[0]);

        if (spent + amount > 100) {
          return 0;
        }

        spent += amount;
        return 1;
      })
    };
    const checkBudget = createBudgetChecker(redisClient);
    const logger = { info: vi.fn() };

    const first = await handleGuardedTransfer({ logger, checkBudget }, {
      requestId: "req_1",
      amount: 40,
      currency: "USD",
      sourceAccountId: "acct_src",
      destinationAccountId: "acct_dest"
    });
    const second = await handleGuardedTransfer({ logger, checkBudget }, {
      requestId: "req_2",
      amount: 40,
      currency: "USD",
      sourceAccountId: "acct_src",
      destinationAccountId: "acct_dest"
    });
    const third = await handleGuardedTransfer({ logger, checkBudget }, {
      requestId: "req_3",
      amount: 40,
      currency: "USD",
      sourceAccountId: "acct_src",
      destinationAccountId: "acct_dest"
    });

    expect(first).toEqual({ status: "PENDING" });
    expect(second).toEqual({ status: "PENDING" });
    expect(third).toEqual({ error: "BUDGET_EXCEEDED" });
    expect(redisClient.eval).toHaveBeenCalledTimes(3);
  });
});
