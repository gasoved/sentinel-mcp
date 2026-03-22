import type {
  GuardedOperationErrorResult,
  GuardedOperationResponse,
  GuardrailStatus,
  HederaAuditRecord
} from "./types.js";
import type { TenantPolicyResolver } from "./policy.js";
import { DEFAULT_TENANT_POLICY } from "./policy.js";

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
const DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
const MINUTE_WINDOW_MS = 60 * 1000;
const MAX_PER_TRANSACTION = DEFAULT_TENANT_POLICY.maxPerTransaction;
const MAX_PER_DAY = DEFAULT_TENANT_POLICY.maxPerDay;
const MAX_TRANSACTIONS_PER_MINUTE = DEFAULT_TENANT_POLICY.maxTransactionsPerMinute;
const RECENT_AUDITS_LIMIT = 10;

const ENFORCE_GUARDRAILS_SCRIPT = `
local amountKey = KEYS[1]
local countKey = KEYS[2]

local amount = tonumber(ARGV[1])
local now = tonumber(ARGV[2])
local perTxLimit = tonumber(ARGV[3])
local dailyLimit = tonumber(ARGV[4])
local minuteLimit = tonumber(ARGV[5])
local dailyWindowMs = tonumber(ARGV[6])
local minuteWindowMs = tonumber(ARGV[7])
local amountMember = ARGV[8]
local countMember = ARGV[9]

if amount > perTxLimit then
  return cjson.encode({
    status = "BUDGET_EXCEEDED",
    message = "Transaction amount exceeds the per-transaction limit."
  })
end

redis.call("ZREMRANGEBYSCORE", amountKey, "-inf", now - dailyWindowMs)
redis.call("ZREMRANGEBYSCORE", countKey, "-inf", now - minuteWindowMs)

local amountEntries = redis.call("ZRANGEBYSCORE", amountKey, now - dailyWindowMs, "+inf")
local dailySpent = 0

for _, entry in ipairs(amountEntries) do
  local separator = string.find(entry, "|")
  if separator ~= nil then
    dailySpent = dailySpent + tonumber(string.sub(entry, separator + 1))
  end
end

if dailySpent + amount > dailyLimit then
  return cjson.encode({
    status = "BUDGET_EXCEEDED",
    message = "Daily velocity limit exceeded."
  })
end

local transactionCount = redis.call("ZCOUNT", countKey, now - minuteWindowMs, "+inf")

if transactionCount >= minuteLimit then
  return cjson.encode({
    status = "RATE_LIMITED",
    message = "Per-minute transaction rate limit exceeded."
  })
end

redis.call("ZADD", amountKey, now, amountMember)
redis.call("ZADD", countKey, now, countMember)
redis.call("EXPIRE", amountKey, math.ceil(dailyWindowMs / 1000) + 60)
redis.call("EXPIRE", countKey, math.ceil(minuteWindowMs / 1000) + 60)

return cjson.encode({
  status = "OK",
  daily_spent = dailySpent + amount,
  transactions_last_minute = transactionCount + 1
})
`;

export interface RedisClient {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    mode: "EX",
    durationSeconds: number,
    condition?: "NX"
  ): Promise<"OK" | null>;
  del(...keys: string[]): Promise<number>;
  eval(
    script: string,
    keyCount: number,
    ...args: Array<string | number>
  ): Promise<unknown>;
  lpush(key: string, value: string): Promise<number>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
  lrange(key: string, start: number, stop: number): Promise<string[]>;
  zrangebyscore(key: string, min: number | string, max: number | string): Promise<string[]>;
  zcount(key: string, min: number | string, max: number | string): Promise<number>;
}

interface GuardrailScriptResult {
  status: "OK" | "BUDGET_EXCEEDED" | "RATE_LIMITED";
  message?: string;
  daily_spent?: number;
  transactions_last_minute?: number;
}

export type BeginRequestResult =
  | { kind: "accepted" }
  | { kind: "cached"; response: GuardedOperationResponse }
  | { kind: "rejected"; response: GuardedOperationErrorResult };

export interface GuardrailService {
  beginRequest(
    tenantId: string,
    agentId: string,
    idempotencyKey: string,
    amount: number
  ): Promise<BeginRequestResult>;
  completeRequest(
    tenantId: string,
    agentId: string,
    idempotencyKey: string,
    response: GuardedOperationResponse
  ): Promise<void>;
  abandonRequest(tenantId: string, agentId: string, idempotencyKey: string): Promise<void>;
  recordAudit(tenantId: string, agentId: string, record: HederaAuditRecord): Promise<void>;
  getStatus(tenantId: string, agentId: string): Promise<GuardrailStatus>;
  resetBudget(tenantId: string, agentId: string): Promise<void>;
}

function getLockKey(
  tenantId: string,
  agentId: string,
  idempotencyKey: string
): string {
  return `sentinel:${tenantId}:${agentId}:idem:${idempotencyKey}`;
}

function getResponseKey(
  tenantId: string,
  agentId: string,
  idempotencyKey: string
): string {
  return `sentinel:${tenantId}:${agentId}:idem:resp:${idempotencyKey}`;
}

function getAmountKey(tenantId: string, agentId: string): string {
  return `sentinel:${tenantId}:${agentId}:velocity:amount`;
}

function getCountKey(tenantId: string, agentId: string): string {
  return `sentinel:${tenantId}:${agentId}:velocity:count`;
}

function getAuditKey(tenantId: string, agentId: string): string {
  return `sentinel:${tenantId}:${agentId}:audit:recent`;
}

function parseCachedResponse(value: string): GuardedOperationResponse {
  return JSON.parse(value) as GuardedOperationResponse;
}

function parseGuardrailResult(value: string): GuardrailScriptResult {
  return JSON.parse(value) as GuardrailScriptResult;
}

function sumDailyAmounts(entries: string[]): number {
  return entries.reduce((total, entry) => {
    const separator = entry.indexOf("|");

    if (separator === -1) {
      return total;
    }

    return total + Number(entry.slice(separator + 1));
  }, 0);
}

export function createGuardrailService(
  redisClient: RedisClient,
  policyResolver: TenantPolicyResolver = {
    resolve: async () => DEFAULT_TENANT_POLICY
  },
  nowProvider: () => number = () => Date.now()
): GuardrailService {
  return {
    async beginRequest(tenantId, agentId, idempotencyKey, amount) {
      const responseKey = getResponseKey(tenantId, agentId, idempotencyKey);
      const cached = await redisClient.get(responseKey);

      if (cached !== null) {
        return { kind: "cached", response: parseCachedResponse(cached) };
      }

      const lockKey = getLockKey(tenantId, agentId, idempotencyKey);
      const lockResult = await redisClient.set(
        lockKey,
        JSON.stringify({ status: "IN_PROGRESS" }),
        "EX",
        IDEMPOTENCY_TTL_SECONDS,
        "NX"
      );

      if (lockResult === null) {
        const existing = await redisClient.get(responseKey);

        if (existing !== null) {
          return { kind: "cached", response: parseCachedResponse(existing) };
        }

        return {
          kind: "rejected",
          response: {
            error: "IDEMPOTENCY_CONFLICT",
            message: "A request with this idempotency key is already in progress.",
            idempotency_key: idempotencyKey,
            retryable: true
          }
        };
      }

      const now = nowProvider();
      const policy = await policyResolver.resolve(tenantId);
      const guardrailResult = parseGuardrailResult(
        String(
          await redisClient.eval(
          ENFORCE_GUARDRAILS_SCRIPT,
          2,
          getAmountKey(tenantId, agentId),
          getCountKey(tenantId, agentId),
          amount.toString(),
          now.toString(),
          policy.maxPerTransaction.toString(),
          policy.maxPerDay.toString(),
          policy.maxTransactionsPerMinute.toString(),
          DAILY_WINDOW_MS.toString(),
          MINUTE_WINDOW_MS.toString(),
          `${idempotencyKey}|${amount.toFixed(2)}`,
          `${idempotencyKey}|${now}`
        )
        )
      );

      if (guardrailResult.status === "OK") {
        return { kind: "accepted" };
      }

      const response: GuardedOperationErrorResult = {
        error:
          guardrailResult.status === "RATE_LIMITED"
            ? "RATE_LIMITED"
            : "BUDGET_EXCEEDED",
        message:
          guardrailResult.message ??
          "The request violates Sentinel velocity guardrails.",
        idempotency_key: idempotencyKey,
        retryable: false
      };

      await this.completeRequest(tenantId, agentId, idempotencyKey, response);

      return { kind: "rejected", response };
    },

    async completeRequest(tenantId, agentId, idempotencyKey, response) {
      await redisClient.set(
        getResponseKey(tenantId, agentId, idempotencyKey),
        JSON.stringify(response),
        "EX",
        IDEMPOTENCY_TTL_SECONDS
      );
    },

    async abandonRequest(tenantId, agentId, idempotencyKey) {
      await redisClient.del(getLockKey(tenantId, agentId, idempotencyKey));
    },

    async recordAudit(tenantId, agentId, record) {
      const auditKey = getAuditKey(tenantId, agentId);

      await redisClient.lpush(auditKey, JSON.stringify(record));
      await redisClient.ltrim(auditKey, 0, RECENT_AUDITS_LIMIT - 1);
    },

    async getStatus(tenantId, agentId) {
      const now = nowProvider();
      const policy = await policyResolver.resolve(tenantId);
      const dailyEntries = await redisClient.zrangebyscore(
        getAmountKey(tenantId, agentId),
        now - DAILY_WINDOW_MS,
        "+inf"
      );
      const recentAuditEntries = await redisClient.lrange(
        getAuditKey(tenantId, agentId),
        0,
        RECENT_AUDITS_LIMIT - 1
      );
      const transactionsLastMinute = await redisClient.zcount(
        getCountKey(tenantId, agentId),
        now - MINUTE_WINDOW_MS,
        "+inf"
      );
      const dailySpent = sumDailyAmounts(dailyEntries);

      return {
        tenant_id: tenantId,
        agent_id: agentId,
        daily_spent: Number(dailySpent.toFixed(2)),
        daily_remaining: Number(
          Math.max(0, policy.maxPerDay - dailySpent).toFixed(2)
        ),
        transactions_last_minute: transactionsLastMinute,
        recent_audits: recentAuditEntries.map((entry) => JSON.parse(entry) as HederaAuditRecord)
      };
    },

    async resetBudget(tenantId, agentId) {
      await redisClient.del(
        getAmountKey(tenantId, agentId),
        getCountKey(tenantId, agentId)
      );
    }
  };
}

export {
  DAILY_WINDOW_MS,
  ENFORCE_GUARDRAILS_SCRIPT,
  IDEMPOTENCY_TTL_SECONDS,
  MAX_PER_DAY,
  MAX_PER_TRANSACTION,
  MAX_TRANSACTIONS_PER_MINUTE,
  MINUTE_WINDOW_MS,
  RECENT_AUDITS_LIMIT
};
