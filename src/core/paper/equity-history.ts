import fs from "fs";
import path from "path";
import type { Redis } from "@upstash/redis";
import { getRedisClient } from "./storage";
import { acquireRedisLease, commitWithLease } from "../storage/redis-lock";

export const COMPARISON_EQUITY_HISTORY_KEY = "cryptopilot:comparison:equity-history:v1";
const DAY_MS = 86_400_000;
const DETAILED_HISTORY_DAYS = 5;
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

async function loadRedisHistory(redis: Redis): Promise<AllBotsEquityHistory> {
  const raw = await redis.get<AllBotsEquityHistory | string>(COMPARISON_EQUITY_HISTORY_KEY);
  if (!raw) return {};
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid stored equity history");
  }
  return parsed;
}

export async function readAllBotsEquityHistory(): Promise<AllBotsEquityHistory> {
  try {
    const redis = getActiveRedis();
    if (redis) {
      return await loadRedisHistory(redis);
    }
    if (isProd()) return {};
    return loadLocalHistory();
  } catch {
    return {};
  }
}

/**
 * Retain detailed recent marks and compact older UTC days. Keep the day's
 * range and both ends of its largest drawdown in chronological order.
 */
export function compactEquityHistory<T>(
  points: T[],
  timestamp: (point: T) => number,
  equity: (point: T) => number,
  now: number
): T[] {
  const cutoffDay = Math.floor(now / DAY_MS) - DETAILED_HISTORY_DAYS;
  const result: T[] = [];
  for (let start = 0; start < points.length;) {
    const day = Math.floor(timestamp(points[start]) / DAY_MS);
    if (day >= cutoffDay) {
      for (let i = start; i < points.length; i++) result.push(points[i]);
      break;
    }
    let end = start + 1;
    let high = start;
    let low = start;
    let drawdownPeak = start;
    let drawdownLow = start;
    let maxDrawdown = 0;
    while (end < points.length && Math.floor(timestamp(points[end]) / DAY_MS) === day) {
      const current = equity(points[end]);
      if (current > equity(points[high])) high = end;
      if (current < equity(points[low])) low = end;
      const peak = equity(points[high]);
      const drawdown = peak > 0 ? (peak - current) / peak : 0;
      if (drawdown > maxDrawdown) {
        maxDrawdown = drawdown;
        drawdownPeak = high;
        drawdownLow = end;
      }
      end++;
    }
    const selected = new Set([start, high, low, drawdownPeak, drawdownLow, end - 1]);
    for (const index of [...selected].sort((a, b) => a - b)) result.push(points[index]);
    start = end;
  }
  return result;
}

/**
 * Records a compact equity snapshot across all 7 bots.
 * Compacts older marks to representative points per UTC day. Never throws into cron callers.
 */
export async function recordAllBotsEquitySnapshot(
  equities: Record<string, number | null | undefined>,
  now = Date.now()
): Promise<void> {
  const redis = getActiveRedis();
  const lease = redis ? await acquireRedisLease(redis, `${COMPARISON_EQUITY_HISTORY_KEY}:lock`, {
    ttlMs: 10_000,
    failFastOnRedisError: true,
    errorContext: "Comparison equity history",
  }).catch(() => null) : null;
  if (redis && !lease) return;

  try {
    const history = redis ? await loadRedisHistory(redis) : isProd() ? {} : loadLocalHistory();
    let changed = false;

    for (const [botId, rawEq] of Object.entries(equities)) {
      if (typeof rawEq !== "number" || !Number.isFinite(rawEq)) continue;
      const eq = Number(rawEq.toFixed(2));
      const series = Array.isArray(history[botId]) ? [...history[botId]] : [];
      const last = series[series.length - 1];

      if (last && now < last.t) continue;
      if (last?.t === now) {
        if (last.eq === eq) continue;
        series[series.length - 1] = { t: now, eq };
      } else {
        series.push({ t: now, eq });
      }
      changed = true;
      history[botId] = compactEquityHistory(series, (p) => p.t, (p) => p.eq, now);
    }

    if (!changed) return;

    if (redis && lease) {
      await commitWithLease(redis, lease, COMPARISON_EQUITY_HISTORY_KEY, JSON.stringify(history));
      return;
    }
    if (!isProd()) {
      saveLocalHistory(history);
    }
  } catch {
    // Non-fatal: equity history recording must never break trading cycles
  } finally {
    await lease?.release().catch(() => undefined);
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
  fullResolution?: boolean;
  historyStart?: number;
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
    fullResolution = false,
    historyStart = 0,
  } = params;

  const raw: EquityPoint[] = [];
  const pushPoint = (t: unknown, eq: unknown) => {
    const ts = Number(t);
    const val = Number(eq);
    if (Number.isFinite(ts) && ts > 0 && ts >= historyStart && ts <= now && Number.isFinite(val)) {
      raw.push({ t: ts, eq: Number(val.toFixed(2)) });
    }
  };

  const firstObservation = Math.min(...[...storedPoints, ...extraPoints].filter((p) => p.t >= historyStart).map((p) => p.t));
  const start = Math.min(startedAt ?? Infinity, firstObservation);
  if (Number.isFinite(start)) {
    pushPoint(start, initialBalance);
  }

  const richPointsCount = [...storedPoints, ...extraPoints].filter((p) => p.t >= historyStart).length;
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

  return fullResolution ? deduped : sampleEquityCurve(deduped);
}

export function sampleEquityCurve(points: EquityPoint[]): EquityPoint[] {
  if (points.length <= MAX_CURVE_POINTS) return points;

  // Downsample evenly while preserving exact first and last points
  const out: EquityPoint[] = [points[0]];
  const step = (points.length - 1) / (MAX_CURVE_POINTS - 1);
  for (let i = 1; i < MAX_CURVE_POINTS - 1; i++) {
    out.push(points[Math.round(i * step)]);
  }
  out.push(points[points.length - 1]);
  return out;
}
