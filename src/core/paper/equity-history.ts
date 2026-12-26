import fs from "fs";
import path from "path";
import type { Redis } from "@upstash/redis";
import { getRedisClient } from "./storage";

export const COMPARISON_EQUITY_HISTORY_KEY = "cryptopilot:comparison:equity-history:v1";
const THIRTY_MIN_MS = 30 * 60_000;
const MAX_POINTS_PER_BOT = 360;
const MAX_CURVE_POINTS = 100;

export interface EquityPoint {
  t: number;
  eq: number;
}

export type AllBotsEquityHistory = Record<string, EquityPoint[]>;

const localHistoryPath = path.join(process.cwd(), "data", "comparison_equity_history.json");
let customEquityHistoryRedis: Redis | null | undefined = undefined;

export function setCustomEquityHistoryRedisClient(client: Redis | null | undefined) {
  customEquityHistoryRedis = client;
}

function getActiveRedis(): Redis | null {
  if (customEquityHistoryRedis !== undefined) return customEquityHistoryRedis;
  return getRedisClient();
}

function isProd(): boolean {
  return process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
}

function loadLocalHistory(): AllBotsEquityHistory {
  try {
    if (!fs.existsSync(localHistoryPath)) return {};
    const raw = fs.readFileSync(localHistoryPath, "utf-8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as AllBotsEquityHistory) : {};
  } catch {
    return {};
  }
}

function saveLocalHistory(history: AllBotsEquityHistory): void {
  const dir = path.dirname(localHistoryPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${localHistoryPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(history), "utf-8");
  fs.renameSync(tmp, localHistoryPath);
}

export async function readAllBotsEquityHistory(): Promise<AllBotsEquityHistory> {
  try {
    const redis = getActiveRedis();
    if (redis) {
      const raw = await redis.get<AllBotsEquityHistory | string>(COMPARISON_EQUITY_HISTORY_KEY);
      if (!raw) return {};
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return parsed && typeof parsed === "object" ? (parsed as AllBotsEquityHistory) : {};
    }
    if (isProd()) return {};
    return loadLocalHistory();
  } catch {
    return {};
  }
}

/**
 * Records a compact equity snapshot across all 7 bots.
 * Deduplicates points closer than 30 minutes (updating the latest value in-place)
 * and caps each bot series at 360 points. Never throws into cron callers.
 */
export async function recordAllBotsEquitySnapshot(
  equities: Record<string, number | null | undefined>,
  now = Date.now()
): Promise<void> {
  try {
    const history = await readAllBotsEquityHistory();
    let changed = false;

    for (const [botId, rawEq] of Object.entries(equities)) {
      if (typeof rawEq !== "number" || !Number.isFinite(rawEq)) continue;
      const eq = Number(rawEq.toFixed(2));
      const series = Array.isArray(history[botId]) ? [...history[botId]] : [];
      const last = series[series.length - 1];

      if (last && now - last.t < THIRTY_MIN_MS && now >= last.t) {
        if (last.eq !== eq || now !== last.t) {
          series[series.length - 1] = { t: now, eq };
          changed = true;
        }
      } else {
        series.push({ t: now, eq });
        changed = true;
      }

      if (series.length > MAX_POINTS_PER_BOT) {
        series.splice(0, series.length - MAX_POINTS_PER_BOT);
      }
      history[botId] = series;
    }

    if (!changed) return;

    const redis = getActiveRedis();
    if (redis) {
      await redis.set(COMPARISON_EQUITY_HISTORY_KEY, JSON.stringify(history));
      return;
    }
    if (!isProd()) {
      saveLocalHistory(history);
    }
  } catch {
    // Non-fatal: equity history recording must never break trading cycles
  }
}

export interface BuildBotEquityCurveParams {
  initialBalance: number;
  currentEquity: number | null;
  startedAt: number | null;
  lastUpdated: number | null;
  trades: any[];
  storedPoints?: EquityPoint[];
  extraPoints?: EquityPoint[];
  now: number;
}

/**
 * Pure function reconstructing a clean, deduplicated, chronologically sorted
 * equity curve (max 100 points) for a single bot.
 */
export function buildBotEquityCurve(params: BuildBotEquityCurveParams): EquityPoint[] {
  const {
    initialBalance,
    currentEquity,
    startedAt,
    lastUpdated,
    trades,
    storedPoints = [],
    extraPoints = [],
    now,
  } = params;

  const raw: EquityPoint[] = [];
  const pushPoint = (t: unknown, eq: unknown) => {
    const ts = Number(t);
    const val = Number(eq);
    if (Number.isFinite(ts) && ts > 0 && Number.isFinite(val)) {
      raw.push({ t: ts, eq: Number(val.toFixed(2)) });
    }
  };

  if (startedAt && startedAt > 0) {
    pushPoint(startedAt, initialBalance);
  }

  const richPointsCount = storedPoints.length + extraPoints.length;
  if (richPointsCount < 2 && Array.isArray(trades) && trades.length > 0) {
    const sortedTrades = [...trades]
      .map((tr) => ({
        ts: Number(tr.exitTimestamp ?? tr.closedAt ?? 0),
        pnl: Number("netPnl" in tr ? tr.netPnl : tr.realizedPnl ?? 0),
      }))
      .filter((tr) => Number.isFinite(tr.ts) && tr.ts > 0 && Number.isFinite(tr.pnl))
      .sort((a, b) => a.ts - b.ts);

    let running = initialBalance;
    for (const tr of sortedTrades) {
      running += tr.pnl;
      pushPoint(tr.ts, running);
    }
  }

  for (const pt of extraPoints) pushPoint(pt.t, pt.eq);
  for (const pt of storedPoints) pushPoint(pt.t, pt.eq);

  if (currentEquity !== null && Number.isFinite(currentEquity)) {
    pushPoint(lastUpdated ?? now, currentEquity);
  }

  if (raw.length === 0) return [];

  raw.sort((a, b) => a.t - b.t);

  // Deduplicate exact timestamps, keeping the latest value
  const deduped: EquityPoint[] = [];
  for (const pt of raw) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.t === pt.t) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }

  if (deduped.length <= MAX_CURVE_POINTS) return deduped;

  // Downsample evenly while preserving exact first and last points
  const out: EquityPoint[] = [deduped[0]];
  const step = (deduped.length - 1) / (MAX_CURVE_POINTS - 1);
  for (let i = 1; i < MAX_CURVE_POINTS - 1; i++) {
    out.push(deduped[Math.round(i * step)]);
  }
  out.push(deduped[deduped.length - 1]);
  return out;
}
