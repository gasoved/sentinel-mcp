import { vi } from "vitest";

import { createGuardrailService, type RedisClient } from "../src/budget.js";
import {
  DEFAULT_TENANT_POLICY,
  type TenantPolicyResolver,
  StaticTenantPolicyResolver
} from "../src/policy.js";
import { DefaultTenantResolver } from "../src/tenant.js";
import type { ToolDependencies } from "../src/tools.js";

export class MemoryRedis implements RedisClient {
  private readonly values = new Map<
    string,
    { value: string; expiresAt: number | null }
  >();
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

  async eval(_script: string, _keyCount: number, ...args: Array<string | number>): Promise<string> {
    const amountKey = String(args[0]);
    const countKey = String(args[1]);
    const amount = Number(args[2]);
    const now = Number(args[3]);
    const perTxLimit = Number(args[4]);
    const dailyLimit = Number(args[5]);
    const minuteLimit = Number(args[6]);
    const dailyWindowMs = Number(args[7]);
    const minuteWindowMs = Number(args[8]);
    const amountMember = String(args[9]);
    const countMember = String(args[10]);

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
    return (await this.zrangebyscore(key, min, max)).length;
  }
}

export function createToolDependencies(
  nowMs = 1_700_000_000_000,
  policyResolver: TenantPolicyResolver = new StaticTenantPolicyResolver()
): {
  redis: MemoryRedis;
  treasuryProvider: {
    name: "circle";
    capabilities: Set<string>;
    supports: ReturnType<typeof vi.fn>;
    createTransfer: ReturnType<typeof vi.fn>;
    createRefund: ReturnType<typeof vi.fn>;
  };
  dependencies: ToolDependencies;
} {
  const redis = new MemoryRedis();
  redis.setNow(nowMs);
  const treasuryProvider = {
    name: "circle" as const,
    capabilities: new Set(["stablecoin_transfer", "stablecoin_refund"]),
    supports: vi.fn((capability: string) =>
      ["stablecoin_transfer", "stablecoin_refund"].includes(capability)
    ),
    createTransfer: vi.fn().mockResolvedValue({
      provider_reference_id: "transfer_1",
      provider_status: "pending",
      status: "PENDING",
      provider_metadata: { chain: "ETH" }
    }),
    createRefund: vi.fn().mockResolvedValue({
      provider_reference_id: "refund_1",
      provider_status: "pending",
      status: "PENDING",
      provider_metadata: { payment_id: "payment_1" }
    })
  };

  return {
    redis,
    treasuryProvider,
    dependencies: {
      logger: { info: vi.fn(), error: vi.fn() },
      guardrails: createGuardrailService(
        redis,
        policyResolver,
        () => nowMs
      ),
      publishToolEvent: vi.fn().mockResolvedValue({
        intent_hash: "abc123",
        hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
        hedera_sequence_number: "44"
      }),
      tenantResolver: new DefaultTenantResolver(),
      policyResolver,
      treasuryProviders: {
        resolve: vi.fn().mockResolvedValue(treasuryProvider)
      },
      now: () => new Date(nowMs)
    }
  };
}
