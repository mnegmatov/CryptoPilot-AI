import fs from "fs";
import path from "path";
import type { Redis } from "@upstash/redis";
import { getRedisClient } from "../paper/storage";
import { acquireRedisLease, commitWithLease, DEFAULT_LOCK_TTL_MS, type RedisLease } from "../storage/redis-lock";
import { archiveCycle } from "../paper/archive";
import type { AiPilotAccount } from "./types";

export const AI_PILOT_STORAGE_KEY = "cryptopilot:ai-pilot:v1";
export const AI_PILOT_LOCK_KEY = "cryptopilot:ai-pilot:lock";

const localFilePath = path.join(process.cwd(), "data", "ai_pilot_state.json");
let localLockPromise: Promise<void> = Promise.resolve();
let customAiPilotRedis: Redis | null | undefined = undefined;

export function setCustomAiPilotRedisClient(client: Redis | null | undefined) {
  customAiPilotRedis = client;
}

function getActiveRedis(): Redis | null {
  if (customAiPilotRedis !== undefined) return customAiPilotRedis;
  return getRedisClient();
}

function isProd(): boolean {
  return process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
}

export function createInitialAiPilotAccount(now = Date.now()): AiPilotAccount {
  return {
    id: "ai-pilot",
    startedAt: now,
    initialBalance: 10_000,
    cash: 10_000,
    equity: 10_000,
    peakEquity: 10_000,
    unrealizedPnl: 0,
    realizedPnl: 0,
    feesPaid: 0,
    slippagePaid: 0,
    fundingPaid: 0,
    maxDrawdownPct: 0,
    currentDrawdownPct: 0,
    positions: [],
    tradeHistory: [],
    decisions: [],
    snapshots: [{ timestamp: now, equity: 10_000, cash: 10_000, unrealizedPnl: 0, realizedPnl: 0, drawdownPct: 0, openPositions: 0, dailyPnl: 0 }],
    telemetries: {},
    lastProcessedCandles: {},
    lastExitTimestamps: {},
    lossStreak: 0,
    streakPauseUntil: 0,
    emergencyStop: false,
    activeModelVersion: "champion-v1",
    filterMode: "ml_filter",
    status: "WAITING",
    statusMessageRu: "Ожидание первого автоматического цикла AI Pilot",
    lastUpdated: now,
    lastSuccessfulCycleAt: 0,
    missedCyclesEstimate: 0,
    cycleCount: 0,
    lastError: null,
    challengerSummary: {
      championVersion: "ai-pilot-champion-v1",
      challengerVersion: "ai-pilot-challenger-v2-external",
      shadowObservations: 0,
      agreementRatePct: null,
      championExperimental: true,
      challengerExperimental: true,
      rollbackHistory: [],
    },
    archive: [],
    version: 1,
  };
}

function saveLocal(account: AiPilotAccount) {
  const dir = path.dirname(localFilePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${localFilePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(account, null, 2), "utf-8");
  fs.renameSync(tmp, localFilePath);
}

function loadLocal(): AiPilotAccount {
  if (fs.existsSync(localFilePath)) {
    const raw = fs.readFileSync(localFilePath, "utf-8");
    if (raw.trim()) {
      const parsed = JSON.parse(raw) as AiPilotAccount;
      if (parsed && typeof parsed.equity === "number" && Array.isArray(parsed.positions) && Array.isArray(parsed.tradeHistory)) {
        if (!Array.isArray(parsed.archive)) parsed.archive = [];
        if (!Array.isArray(parsed.decisions)) parsed.decisions = [];
        if (!Array.isArray(parsed.snapshots)) parsed.snapshots = [];
        return parsed;
      }
    }
  }
  const init = createInitialAiPilotAccount();
  saveLocal(init);
  return init;
}

export async function getAiPilotAccount(): Promise<AiPilotAccount> {
  const redis = getActiveRedis();
  if (redis) {
    const raw = await redis.get<AiPilotAccount | string>(AI_PILOT_STORAGE_KEY);
    if (raw) {
      const parsed = (typeof raw === "string" ? JSON.parse(raw) : raw) as AiPilotAccount;
      if (!Array.isArray(parsed.archive)) parsed.archive = [];
      if (!Array.isArray(parsed.decisions)) parsed.decisions = [];
      if (!Array.isArray(parsed.snapshots)) parsed.snapshots = [];
      return parsed;
    }
    const init = createInitialAiPilotAccount();
    const res = await redis.set(AI_PILOT_STORAGE_KEY, JSON.stringify(init), { nx: true });
    if (res !== "OK") {
      const reread = await redis.get<AiPilotAccount | string>(AI_PILOT_STORAGE_KEY);
      if (reread) return (typeof reread === "string" ? JSON.parse(reread) : reread) as AiPilotAccount;
    }
    return init;
  }
  if (isProd()) {
    throw new Error("Production Configuration Error: Upstash Redis is required for AI Pilot state.");
  }
  return loadLocal();
}

export async function mutateAiPilotAccount<T>(
  mutator: (account: AiPilotAccount) => Promise<{ result: T; modified: boolean }> | { result: T; modified: boolean }
): Promise<{ result: T; account: AiPilotAccount }> {
  const redis = getActiveRedis();
  if (redis) {
    const lease: RedisLease = await acquireRedisLease(redis, AI_PILOT_LOCK_KEY, {
      ttlMs: DEFAULT_LOCK_TTL_MS,
      failFastOnRedisError: isProd(),
      errorContext: "AI Pilot",
    });
    try {
      const account = await getAiPilotAccount();
      const { result, modified } = await mutator(account);
      if (modified) {
        account.version = (account.version || 0) + 1;
        account.lastUpdated = Date.now();
        await commitWithLease(redis, lease, AI_PILOT_STORAGE_KEY, JSON.stringify(account));
      }
      return { result, account };
    } finally {
      await lease.release();
    }
  }
  if (isProd()) {
    throw new Error("Production Configuration Error: Upstash Redis is required for AI Pilot state.");
  }
  let release = () => {};
  const prev = localLockPromise;
  localLockPromise = new Promise((r) => {
    release = r;
  });
  await prev;
  try {
    const account = loadLocal();
    const { result, modified } = await mutator(account);
    if (modified) {
      account.version = (account.version || 0) + 1;
      account.lastUpdated = Date.now();
      saveLocal(account);
    }
    return { result, account };
  } finally {
    release();
  }
}

export async function resetAiPilotAccount(): Promise<AiPilotAccount> {
  const redis = getActiveRedis();
  const { account } = await mutateAiPilotAccount(async (acc) => {
    if (redis && (acc.positions.length || acc.tradeHistory.length || acc.decisions.length)) {
      await redis.set(`${AI_PILOT_STORAGE_KEY}:backup:${acc.version}`, JSON.stringify(acc), { nx: true });
    }
    const archived = archiveCycle(
      {
        archive: acc.archive,
        positions: acc.positions.map((p) => ({
          id: p.id,
          asset: p.asset,
          type: p.direction,
          status: "OPEN" as const,
          entryPrice: p.entryPrice,
          currentPrice: p.currentPrice,
          stopLoss: p.stopPrice,
          takeProfit: 0,
          sizeUnits: p.qty,
          notionalValue: p.notional,
          marginUsed: p.notional,
          unrealizedPnl: p.unrealizedPnl,
          unrealizedPnlPercent: p.unrealizedPnlPercent,
          realizedPnl: -p.openFee,
          openFee: p.openFee,
          openedAt: p.entryTimestamp,
          strategyVersion: `AI_PILOT_${p.strategy}`,
        })),
        tradeHistory: acc.tradeHistory.map((t) => ({
          id: t.id,
          asset: t.asset,
          type: t.direction,
          status: "CLOSED" as const,
          entryPrice: t.entryPrice,
          currentPrice: t.exitPrice,
          exitPrice: t.exitPrice,
          stopLoss: t.stopPrice,
          takeProfit: 0,
          sizeUnits: t.qty,
          notionalValue: t.notional,
          marginUsed: t.notional,
          unrealizedPnl: 0,
          unrealizedPnlPercent: 0,
          realizedPnl: t.netPnl,
          openFee: t.fees / 2,
          exitFee: t.fees / 2,
          openedAt: t.entryTimestamp,
          closedAt: t.exitTimestamp,
          closeReason: t.exitReason,
          strategyVersion: `AI_PILOT_${t.strategy}`,
        })),
      },
      "reset"
    );
    const fresh = createInitialAiPilotAccount();
    fresh.archive = archived;
    fresh.activeModelVersion = acc.activeModelVersion;
    fresh.challengerSummary.rollbackHistory = acc.challengerSummary.rollbackHistory;
    Object.assign(acc, fresh);
    return { result: null, modified: true };
  });
  return account;
}
