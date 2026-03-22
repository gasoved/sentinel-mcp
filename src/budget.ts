import type { GuardedOperationErrorResult } from "./types.js";

const DAILY_BUDGET_KEY = "agent:budget:daily";
const DAILY_BUDGET_LIMIT = 100;

const CHECK_BUDGET_SCRIPT = `
local current = tonumber(redis.call("GET", KEYS[1]) or "0")
local increment = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])

if current + increment > limit then
  return 0
end

redis.call("INCRBYFLOAT", KEYS[1], increment)
return 1
`;

export interface BudgetRedisClient {
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

export type CheckBudget = (amount: number) => Promise<GuardedOperationErrorResult | null>;

export function createBudgetChecker(redisClient: BudgetRedisClient): CheckBudget {
  return async (amount: number) => {
    const result = await redisClient.eval(CHECK_BUDGET_SCRIPT, {
      keys: [DAILY_BUDGET_KEY],
      arguments: [amount.toString(), DAILY_BUDGET_LIMIT.toString()]
    });

    if (result === 1 || result === "1") {
      return null;
    }

    return { error: "BUDGET_EXCEEDED" };
  };
}

export {
  CHECK_BUDGET_SCRIPT,
  DAILY_BUDGET_KEY,
  DAILY_BUDGET_LIMIT
};
