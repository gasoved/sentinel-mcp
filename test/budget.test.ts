import { describe, expect, it, vi } from "vitest";

import {
  createGuardrailService,
  DAILY_WINDOW_MS,
  IDEMPOTENCY_TTL_SECONDS,
  MAX_PER_DAY,
  MAX_PER_TRANSACTION,
  MINUTE_WINDOW_MS,
  RECENT_AUDITS_LIMIT
} from "../src/budget.js";
import { StaticTenantPolicyResolver } from "../src/policy.js";
import { MemoryRedis } from "./support.js";

describe("guardrail service", () => {
  const tenantId = "default";

  it("accepts requests, caches responses, and returns status data", async () => {
    const redis = new MemoryRedis();
    redis.setNow(1_700_000_000_000);
    const service = createGuardrailService(
      redis,
      new StaticTenantPolicyResolver(),
      () => 1_700_000_000_000
    );
    const accepted = await service.beginRequest(
      tenantId,
      "agent-a",
      "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      25
    );

    expect(accepted).toEqual({ kind: "accepted" });

    await service.completeRequest(
      tenantId,
      "agent-a",
      "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      {
        status: "PENDING",
        tenant_id: tenantId,
        provider: "circle",
        provider_status: "pending",
        provider_reference_id: "transfer_1",
        idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
        hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
        hedera_sequence_number: "44"
      }
    );

    await service.recordAudit(tenantId, "agent-a", {
      tenant_id: tenantId,
      agent_id: "agent-a",
      tool: "guarded_transfer",
      idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      intent_hash: "hash_1",
      hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
      hedera_sequence_number: "44"
    });

    const duplicate = await service.beginRequest(
      tenantId,
      "agent-a",
      "8fc148c1-bfc9-4d4b-b38c-03d032521861",
      25
    );
    const status = await service.getStatus(tenantId, "agent-a");

    expect(duplicate).toEqual({
      kind: "cached",
      response: {
        status: "PENDING",
        tenant_id: tenantId,
        provider: "circle",
        provider_status: "pending",
        provider_reference_id: "transfer_1",
        idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
        hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
        hedera_sequence_number: "44"
      }
    });
    expect(status).toEqual({
      tenant_id: tenantId,
      agent_id: "agent-a",
      daily_spent: 25,
      daily_remaining: MAX_PER_DAY - 25,
      transactions_last_minute: 1,
      recent_audits: [
        {
          tenant_id: tenantId,
          agent_id: "agent-a",
          tool: "guarded_transfer",
          idempotency_key: "8fc148c1-bfc9-4d4b-b38c-03d032521861",
          intent_hash: "hash_1",
          hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
          hedera_sequence_number: "44"
        }
      ]
    });
  });

  it("rejects in-flight duplicates before a response is cached", async () => {
    const redis = new MemoryRedis();
    redis.setNow(1_700_000_000_000);
    const service = createGuardrailService(
      redis,
      new StaticTenantPolicyResolver(),
      () => 1_700_000_000_000
    );

    await service.beginRequest(tenantId, "agent-a", "key-1", 25);
    const duplicate = await service.beginRequest(tenantId, "agent-a", "key-1", 25);

    expect(duplicate).toEqual({
      kind: "rejected",
      response: {
        error: "IDEMPOTENCY_CONFLICT",
        message: "A request with this idempotency key is already in progress.",
        idempotency_key: "key-1",
        retryable: true
      }
    });
  });

  it("enforces the per-transaction limit", async () => {
    const redis = new MemoryRedis();
    redis.setNow(1_700_000_000_000);
    const service = createGuardrailService(
      redis,
      new StaticTenantPolicyResolver(),
      () => 1_700_000_000_000
    );

    const result = await service.beginRequest(
      tenantId,
      "agent-a",
      "key-2",
      MAX_PER_TRANSACTION + 1
    );

    expect(result).toEqual({
      kind: "rejected",
      response: {
        error: "BUDGET_EXCEEDED",
        message: "Transaction amount exceeds the per-transaction limit.",
        idempotency_key: "key-2",
        retryable: false
      }
    });
  });

  it("clears lock and budget windows when requested", async () => {
    const now = 1_700_000_000_000;
    const redis = new MemoryRedis();
    redis.setNow(now);
    const service = createGuardrailService(
      redis,
      new StaticTenantPolicyResolver(),
      () => now
    );

    await service.beginRequest(tenantId, "agent-a", "key-3", 10);
    await service.abandonRequest(tenantId, "agent-a", "key-3");
    const restarted = await service.beginRequest(tenantId, "agent-a", "key-3", 10);
    await service.resetBudget(tenantId, "agent-a");

    expect(restarted).toEqual({ kind: "accepted" });
    expect(await service.getStatus(tenantId, "agent-a")).toEqual({
      tenant_id: tenantId,
      agent_id: "agent-a",
      daily_spent: 0,
      daily_remaining: MAX_PER_DAY,
      transactions_last_minute: 0,
      recent_audits: []
    });
  });

  it("limits recent audits and supports window expiry", async () => {
    const now = 1_700_000_000_000;
    const redis = new MemoryRedis();
    redis.setNow(now);
    let currentNow = now;
    const service = createGuardrailService(
      redis,
      new StaticTenantPolicyResolver(),
      () => currentNow
    );

    for (let index = 0; index < RECENT_AUDITS_LIMIT + 2; index += 1) {
      await service.recordAudit(tenantId, "agent-a", {
        tenant_id: tenantId,
        agent_id: "agent-a",
        tool: "guarded_transfer",
        idempotency_key: `key-${index}`,
        intent_hash: `hash-${index}`,
        hedera_consensus_timestamp: `2026-03-22T08:00:${index.toString().padStart(2, "0")}.000Z`,
        hedera_sequence_number: `${index}`
      });
    }

    await service.beginRequest(tenantId, "agent-a", "key-window", 50);
    redis.setNow(now + DAILY_WINDOW_MS + MINUTE_WINDOW_MS + 1);
    currentNow = now + DAILY_WINDOW_MS + MINUTE_WINDOW_MS + 1;

    const status = await service.getStatus(tenantId, "agent-a");
    const cachedResponse = await redis.get(
      "sentinel:default:agent-a:idem:resp:key-window"
    );

    expect(status.recent_audits).toHaveLength(RECENT_AUDITS_LIMIT);
    expect(status.recent_audits[0]?.idempotency_key).toBe(
      `key-${RECENT_AUDITS_LIMIT + 1}`
    );
    expect(status.daily_spent).toBe(0);
    expect(status.transactions_last_minute).toBe(0);
    expect(cachedResponse).toBeNull();
  });

  it("returns a cached response when a lock already exists but the response was written later", async () => {
    class ExistingResponseRedis extends MemoryRedis {
      private responseReady = false;

      override async set(
        key: string,
        value: string,
        mode: "EX",
        durationSeconds: number,
        condition?: "NX"
      ) {
        if (condition === "NX") {
          this.responseReady = true;
          return null;
        }

        return super.set(key, value, mode, durationSeconds, condition);
      }

      override async get(key: string) {
        if (this.responseReady && key.includes(":idem:resp:")) {
          return JSON.stringify({
            status: "PENDING",
            tenant_id: tenantId,
            provider: "circle",
            provider_status: "pending",
            provider_reference_id: "transfer_1",
            idempotency_key: "key-4",
            hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
            hedera_sequence_number: "44"
          });
        }

        return super.get(key);
      }
    }

    const service = createGuardrailService(
      new ExistingResponseRedis(),
      new StaticTenantPolicyResolver(),
      () => 1_700_000_000_000
    );
    const result = await service.beginRequest(tenantId, "agent-a", "key-4", 10);

    expect(result).toEqual({
      kind: "cached",
      response: {
        status: "PENDING",
        tenant_id: tenantId,
        provider: "circle",
        provider_status: "pending",
        provider_reference_id: "transfer_1",
        idempotency_key: "key-4",
        hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
        hedera_sequence_number: "44"
      }
    });
  });

  it("uses the fallback guardrail message and ignores malformed amount entries", async () => {
    class FallbackMessageRedis extends MemoryRedis {
      override async eval(): Promise<string> {
        return JSON.stringify({ status: "BUDGET_EXCEEDED" });
      }
    }

    const redis = new FallbackMessageRedis();
    const service = createGuardrailService(
      redis,
      new StaticTenantPolicyResolver(),
      () => 1_700_000_000_000
    );
    await redis.lpush(
      "sentinel:default:agent-a:audit:recent",
      JSON.stringify({
        tenant_id: tenantId,
        agent_id: "agent-a",
        tool: "guarded_transfer",
        idempotency_key: "key-5",
        intent_hash: "hash-5",
        hedera_consensus_timestamp: "2026-03-22T08:00:00.000Z",
        hedera_sequence_number: "45"
      })
    );
    await redis.eval("", 0);
    await (redis as unknown as { zsets: Map<string, Array<{ score: number; member: string }>> })
      .zsets.set("sentinel:default:agent-a:velocity:amount", [
        { score: 1_700_000_000_000, member: "malformed" }
      ]);

    const rejected = await service.beginRequest(tenantId, "agent-a", "key-5", 25);
    const status = await service.getStatus(tenantId, "agent-a");

    expect(rejected).toEqual({
      kind: "rejected",
      response: {
        error: "BUDGET_EXCEEDED",
        message: "The request violates Sentinel velocity guardrails.",
        idempotency_key: "key-5",
        retryable: false
      }
    });
    expect(status.daily_spent).toBe(0);
  });

  it("exports constants needed by the runtime", () => {
    expect(IDEMPOTENCY_TTL_SECONDS).toBe(24 * 60 * 60);
    expect(DAILY_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
    expect(MINUTE_WINDOW_MS).toBe(60 * 1000);
  });

  it("uses the default now provider when none is supplied", async () => {
    const dateNow = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    const service = createGuardrailService(new MemoryRedis());

    expect(
      await service.beginRequest(
        tenantId,
        "agent-a",
        "8b4f4d90-b207-43de-bec8-b23e9bb7d281",
        1
      )
    ).toEqual({ kind: "accepted" });

    dateNow.mockRestore();
  });
});
