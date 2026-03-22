import { describe, expect, it, vi } from "vitest";

import {
  createGuardrailService,
  MAX_TRANSACTIONS_PER_MINUTE,
} from "../src/budget.js";
import { createHederaPublisher, hashToolEvent } from "../src/hedera.js";
import {
  handleGuardedRefund,
  handleGuardedTransfer,
  parseGuardedTransferInput
} from "../src/tools.js";
import type { GuardedOperationResponse } from "../src/types.js";

class MemoryRedis {
  private readonly values = new Map<string, { value: string; expiresAt: number | null }>();
  private readonly lists = new Map<string, string[]>();
  private readonly zsets = new Map<string, Array<{ score: number; member: string }>>();
  private now = 0;

  setNow(now: number): void {
    this.now = now;
  }

  async get(key: string): Promise<string | null> {
    const entry = this.values.get(key);

    if (entry === undefined) {
      return null;
    }

    if (entry.expiresAt !== null && entry.expiresAt <= this.now) {
      this.values.delete(key);
      return null;
    }

    return entry.value;
  }

  async set(
    key: string,
    value: string,
    _mode: "EX",
    durationSeconds: number,
    condition?: "NX"
  ): Promise<"OK" | null> {
    if (condition === "NX" && (await this.get(key)) !== null) {
      return null;
    }

    this.values.set(key, {
      value,
      expiresAt: this.now + durationSeconds * 1000
    });

    return "OK";
  }

  async del(...keys: string[]): Promise<number> {
    let deleted = 0;

    for (const key of keys) {
      deleted += Number(this.values.delete(key));
      deleted += Number(this.lists.delete(key));
      deleted += Number(this.zsets.delete(key));
    }

    return deleted;
  }

  async eval(_script: string, _keyCount: number, ...args: string[]): Promise<string> {
    const amountKey = args[0];
    const countKey = args[1];
    const amount = Number(args[2]);
    const now = Number(args[3]);
    const perTxLimit = Number(args[4]);
    const dailyLimit = Number(args[5]);
    const minuteLimit = Number(args[6]);
    const dailyWindowMs = Number(args[7]);
    const minuteWindowMs = Number(args[8]);
    const amountMember = args[9];
    const countMember = args[10];

    if (amount > perTxLimit) {
      return JSON.stringify({
        status: "BUDGET_EXCEEDED",
        message: "Transaction amount exceeds the per-transaction limit."
      });
    }

    const amountEntries = (this.zsets.get(amountKey) ?? []).filter(
      (entry) => entry.score >= now - dailyWindowMs
    );
    const countEntries = (this.zsets.get(countKey) ?? []).filter(
      (entry) => entry.score >= now - minuteWindowMs
    );

    this.zsets.set(amountKey, amountEntries);
    this.zsets.set(countKey, countEntries);

    const dailySpent = amountEntries.reduce((total, entry) => {
      const separator = entry.member.indexOf("|");

      return total + Number(entry.member.slice(separator + 1));
    }, 0);

    if (dailySpent + amount > dailyLimit) {
      return JSON.stringify({
        status: "BUDGET_EXCEEDED",
        message: "Daily velocity limit exceeded."
      });
    }

    if (countEntries.length >= minuteLimit) {
      return JSON.stringify({
        status: "RATE_LIMITED",
        message: "Per-minute transaction rate limit exceeded."
      });
    }

    amountEntries.push({ score: now, member: amountMember });
    countEntries.push({ score: now, member: countMember });

    this.zsets.set(amountKey, amountEntries);
    this.zsets.set(countKey, countEntries);

    return JSON.stringify({
      status: "OK",
      daily_spent: dailySpent + amount,
      transactions_last_minute: countEntries.length
    });
  }

  async lpush(key: string, value: string): Promise<number> {
    const entries = this.lists.get(key) ?? [];
    entries.unshift(value);
    this.lists.set(key, entries);
    return entries.length;
  }

  async ltrim(key: string, start: number, stop: number): Promise<unknown> {
    const entries = this.lists.get(key) ?? [];
    this.lists.set(key, entries.slice(start, stop + 1));
    return "OK";
  }

  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    const entries = this.lists.get(key) ?? [];
    return entries.slice(start, stop + 1);
  }

  async zrangebyscore(
    key: string,
    min: number | string,
    max: number | string
  ): Promise<string[]> {
    const entries = this.zsets.get(key) ?? [];
    const minValue = min === "-inf" ? Number.NEGATIVE_INFINITY : Number(min);
    const maxValue = max === "+inf" ? Number.POSITIVE_INFINITY : Number(max);

    return entries
      .filter((entry) => entry.score >= minValue && entry.score <= maxValue)
      .map((entry) => entry.member);
  }

  async zcount(key: string, min: number | string, max: number | string): Promise<number> {
    return (
      await this.zrangebyscore(key, min, max)
    ).length;
  }
}

function createDependencies(nowMs = 1_700_000_000_000) {
  const redis = new MemoryRedis();
  redis.setNow(nowMs);

  return {
    redis,
    dependencies: {
      logger: { info: vi.fn(), error: vi.fn() },
      guardrails: createGuardrailService(redis, () => nowMs),
      publishToolEvent: vi.fn().mockResolvedValue({
        intent_hash: "abc123",
        hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
        hedera_sequence_number: "44"
      }),
      circleProvider: {
        createTransfer: vi.fn().mockResolvedValue({
          provider_reference_id: "transfer_1",
          provider_status: "pending",
          status: "PENDING"
        }),
        createRefund: vi.fn().mockResolvedValue({
          provider_reference_id: "refund_1",
          provider_status: "pending",
          status: "PENDING"
        })
      },
      now: () => new Date(nowMs)
    }
  };
}

describe("guarded tool handlers", () => {
  it("executes a guarded transfer and returns provider and Hedera receipts", async () => {
    const { dependencies } = createDependencies();

    const result = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x1111111111111111111111111111111111111111",
      amount: 25,
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      memo: "invoice-42"
    });

    expect(result).toEqual({
      status: "PENDING",
      provider_status: "pending",
      provider_reference_id: "transfer_1",
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
      hedera_sequence_number: "44"
    });
    expect(dependencies.publishToolEvent).toHaveBeenCalledTimes(1);
    expect(dependencies.circleProvider.createTransfer).toHaveBeenCalledTimes(1);
  });

  it("returns the cached response on duplicate idempotency keys", async () => {
    const { dependencies } = createDependencies();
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
    expect(dependencies.circleProvider.createTransfer).toHaveBeenCalledTimes(1);
  });

  it("hits the daily velocity limit on the fifth call", async () => {
    const { dependencies } = createDependencies();

    const first = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x3333333333333333333333333333333333333333",
      amount: 450,
      idempotency_key: "91db7d01-4fe5-4102-994b-8d0c34bcb8bb"
    });
    const second = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x3333333333333333333333333333333333333333",
      amount: 450,
      idempotency_key: "22f2bc7c-2468-4cb7-9631-8d32936f6298"
    });
    const third = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x3333333333333333333333333333333333333333",
      amount: 450,
      idempotency_key: "db8c7eb6-cb7d-4b8d-b070-a031d05e372f"
    });
    const fourth = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x3333333333333333333333333333333333333333",
      amount: 450,
      idempotency_key: "1dd4ef50-968e-4df1-8222-0c8d7330afcf"
    });
    const fifth = await handleGuardedTransfer(dependencies, {
      agent_id: "agent-a",
      destination_address: "0x3333333333333333333333333333333333333333",
      amount: 450,
      idempotency_key: "df400991-04c8-44ff-b637-37f0656f6e84"
    });

    expect((first as GuardedOperationResponse)).toMatchObject({ status: "PENDING" });
    expect((second as GuardedOperationResponse)).toMatchObject({ status: "PENDING" });
    expect((third as GuardedOperationResponse)).toMatchObject({ status: "PENDING" });
    expect((fourth as GuardedOperationResponse)).toMatchObject({ status: "PENDING" });
    expect(fifth).toEqual({
      error: "BUDGET_EXCEEDED",
      message: "Daily velocity limit exceeded.",
      idempotency_key: "df400991-04c8-44ff-b637-37f0656f6e84",
      retryable: false
    });
  });

  it("enforces the per-minute transaction rate limit", async () => {
    const { dependencies } = createDependencies();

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

  it("hashes the canonical Hedera payload and returns the receipt metadata", async () => {
    const submitIntent = vi.fn().mockResolvedValue({
      intent_hash: "intent_hash",
      hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
      hedera_sequence_number: "77"
    });
    const publishToolEvent = createHederaPublisher({ submitIntent });
    const payload = {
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
