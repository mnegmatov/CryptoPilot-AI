import { NextResponse } from "next/server";
import { PaperTradingService } from "@/core/paper/service";
import { BreakoutPaperService } from "@/core/breakout-paper/service";
import { readShadow } from "@/core/paper/shadow";
import { readShorts } from "@/core/paper/shorts";
import { getAiPilotAccount } from "@/core/ai-pilot/storage";
import { fetchBinanceBatchTickers } from "@/core/data/binance";
import {
  buildBotEquityCurve,
  sampleEquityCurve,
  readAllBotsEquityHistory,
  type EquityPoint,
} from "@/core/paper/equity-history";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

export type ComparisonPeriodKey = "24h" | "7d" | "30d" | "90d" | "1y" | "all";

export interface BotPeriodMetrics {
  returnPct: number | null;
  netProfit: number | null;
  closedTrades: number;
  winRatePct: number | null;
  profitFactor: number | null;
}

const PERIOD_WINDOWS_MS: Record<Exclude<ComparisonPeriodKey, "all">, number> = {
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
  "90d": 90 * 86_400_000,
  "1y": 365 * 86_400_000,
};

export interface BotComparisonRow {
  id: string;
  name: string;
  side: "LONG" | "SHORT" | "ADAPTIVE";
  equity: number | null;
  initialBalance: number;
  netProfit: number | null;
  returnPct: number | null;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  maxDrawdownPct: number | null;
  closedTrades: number;
  openPositions: number;
  winRatePct: number | null;
  profitFactor: number | null;
  startedAt: number | null;
  lastUpdated: number | null;
  fresh: boolean;
  archivedCycles: number;
  archivedTrades: number;
  status: string;
  experimental?: boolean;
  periods?: Record<ComparisonPeriodKey, BotPeriodMetrics>;
  equityCurve?: EquityPoint[];
}

function computeMaxDrawdownPctFromCurve(initialBalance: number, curve: EquityPoint[]): number {
  let peak = initialBalance > 0 ? initialBalance : 0;
  let maxDd = 0;
  for (const pt of curve) {
    if (!Number.isFinite(pt.eq)) continue;
    if (pt.eq > peak) {
      peak = pt.eq;
    } else if (peak > 0) {
      const dd = ((peak - pt.eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
  }
  return Number(maxDd.toFixed(2));
}

function summarizeLedger(
  id: string,
  name: string,
  side: BotComparisonRow["side"],
  account: any,
  now: number,
  overrideStatus?: string,
  experimental?: boolean,
  freshOverride?: boolean
): BotComparisonRow {
  if (!account) {
    return {
      id, name, side, equity: null, initialBalance: 10000, netProfit: null, returnPct: null,
      realizedPnl: null, unrealizedPnl: null, maxDrawdownPct: null, closedTrades: 0, openPositions: 0,
      winRatePct: null, profitFactor: null, startedAt: null, lastUpdated: null, fresh: false,
      archivedCycles: 0, archivedTrades: 0, status: "Недостаточно данных", experimental,
    };
  }
  const initial = Number(account.initialBalance ?? 10000);
  const equity = Number(account.equity ?? initial);
  const netProfit = equity - initial;
  const trades: any[] = Array.isArray(account.tradeHistory) ? account.tradeHistory : [];
  const pnls = trades.map((t) => Number("netPnl" in t ? t.netPnl : t.realizedPnl ?? 0));
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p <= 0);
  const gp = wins.reduce((s, p) => s + p, 0);
  const gl = Math.abs(losses.reduce((s, p) => s + p, 0));
  const pf = gl > 0 ? gp / gl : gp > 0 ? 99.9 : null;
  const lastUpdated = Number(account.lastSuccessfulCycleAt ?? account.lastUpdated ?? 0) || null;
  const fresh = freshOverride !== undefined ? freshOverride : lastUpdated !== null && now - lastUpdated < 25 * 60_000;
  const arch: any[] = Array.isArray(account.archive) ? account.archive : [];
  const archivedTrades = arch.reduce((s, c) => s + (Array.isArray(c.tradeHistory) ? c.tradeHistory.length : 0), 0);
  const firstTradeTs = trades.length
    ? Math.min(...trades.map((t) => Number(t.entryTimestamp ?? t.openedAt ?? now)))
    : null;
  const startedAt = Number(account.startedAt ?? firstTradeTs ?? 0) || null;
  const maxDd = Number(account.maxDrawdownPct ?? account.stats?.maxDrawdown ?? 0);

  const allMetrics: BotPeriodMetrics = {
    netProfit: Number(netProfit.toFixed(2)),
    returnPct: Number(((netProfit / initial) * 100).toFixed(2)),
    closedTrades: trades.length,
    winRatePct: trades.length ? Number(((wins.length / trades.length) * 100).toFixed(1)) : null,
    profitFactor: pf !== null ? Number(pf.toFixed(2)) : null,
  };

  const periods = { all: allMetrics } as Record<ComparisonPeriodKey, BotPeriodMetrics>;
  for (const [key, windowMs] of Object.entries(PERIOD_WINDOWS_MS) as Array<[Exclude<ComparisonPeriodKey, "all">, number]>) {
    const cutoff = now - windowMs;
    const wTrades = trades.filter((t) => {
      const ts = Number(t.exitTimestamp ?? t.closedAt ?? 0);
      return Number.isFinite(ts) && ts >= cutoff;
    });
    const wPnls = wTrades.map((t) => Number("netPnl" in t ? t.netPnl : t.realizedPnl ?? 0));
    const wWins = wPnls.filter((p) => p > 0);
    const wLosses = wPnls.filter((p) => p <= 0);
    const wGp = wWins.reduce((s, p) => s + p, 0);
    const wGl = Math.abs(wLosses.reduce((s, p) => s + p, 0));
    const wNet = wPnls.reduce((s, p) => s + p, 0);
    const wPf = wGl > 0 ? wGp / wGl : wGp > 0 ? 99.9 : null;
    periods[key] = {
      netProfit: Number(wNet.toFixed(2)),
      returnPct: Number(((wNet / initial) * 100).toFixed(2)),
      closedTrades: wTrades.length,
      winRatePct: wTrades.length ? Number(((wWins.length / wTrades.length) * 100).toFixed(1)) : null,
      profitFactor: wPf !== null ? Number(wPf.toFixed(2)) : null,
    };
  }

  return {
    id,
    name,
    side,
    equity: Number(equity.toFixed(2)),
    initialBalance: initial,
    netProfit: allMetrics.netProfit,
    returnPct: allMetrics.returnPct,
    realizedPnl: Number((account.realizedPnl ?? 0).toFixed(2)),
    unrealizedPnl: Number((account.unrealizedPnl ?? 0).toFixed(2)),
    maxDrawdownPct: Number.isFinite(maxDd) ? Number(maxDd.toFixed(2)) : null,
    closedTrades: allMetrics.closedTrades,
    openPositions: Array.isArray(account.positions) ? account.positions.length : 0,
    winRatePct: allMetrics.winRatePct,
    profitFactor: allMetrics.profitFactor,
    startedAt,
    lastUpdated,
    fresh,
    archivedCycles: arch.length,
    archivedTrades,
    status: overrideStatus ?? (fresh ? "ONLINE" : lastUpdated ? "DEGRADED" : "WAITING"),
    experimental,
    periods,
  };
}

export async function GET() {
  const now = Date.now();
  const [modelD, breakout, cross20, shorts, aiPilot, tickers, breakoutSnapshots, storedHistory] = await Promise.all([
    PaperTradingService.getAccount().catch(() => null),
    BreakoutPaperService.getAccount().catch(() => null),
    readShadow().catch(() => null),
    readShorts().catch(() => null),
    getAiPilotAccount().catch(() => null),
    fetchBinanceBatchTickers(["BTCUSDT", "ETHUSDT", "SOLUSDT"]).catch(() => []),
    BreakoutPaperService.getSnapshots?.(120)?.catch(() => []) ?? Promise.resolve([]),
    readAllBotsEquityHistory().catch(() => ({} as Record<string, EquityPoint[]>)),
  ]);

  const hasAiCycleInfo = aiPilot !== null && (aiPilot.cycleCount !== undefined || aiPilot.lastSuccessfulCycleAt !== undefined);
  const aiStale = Boolean(
    aiPilot &&
    typeof aiPilot.lastSuccessfulCycleAt === "number" &&
    aiPilot.lastSuccessfulCycleAt > 0 &&
    now - aiPilot.lastSuccessfulCycleAt > 25 * 60_000
  );
  const aiEffectiveStatus = !aiPilot
    ? undefined
    : hasAiCycleInfo && (aiPilot.cycleCount ?? 0) === 0
      ? "WAITING"
      : aiStale
        ? "OFFLINE"
        : aiPilot.status;
  const aiFreshOverride = !aiPilot
    ? false
    : hasAiCycleInfo
      ? (aiPilot.cycleCount ?? 0) > 0 && !aiStale && (aiPilot.lastSuccessfulCycleAt ?? 0) > 0
      : undefined;

  const bots: BotComparisonRow[] = [
    summarizeLedger("cross20-long", "Vector LONG", "LONG", cross20, now),
    summarizeLedger("model-d-long", "Cruise LONG", "LONG", modelD, now),
    summarizeLedger("breakout-long", "Afterburner LONG", "LONG", breakout, now),
    summarizeLedger("cross20-short", "Vector SHORT", "SHORT", shorts?.cross, now),
    summarizeLedger("model-d-short", "Cruise SHORT", "SHORT", shorts?.model, now),
    summarizeLedger("breakout-short", "Afterburner SHORT", "SHORT", shorts?.breakout, now),
    summarizeLedger(
      "ai-pilot",
      "Autopilot",
      "ADAPTIVE",
      aiPilot,
      now,
      aiEffectiveStatus,
      aiPilot?.challengerSummary?.championExperimental ?? true,
      aiFreshOverride
    ),
  ];

  // Attach chronological equity curves for all 7 bots
  const crossObs = Array.isArray(cross20?.observations) ? cross20.observations : [];
  const crossExtraPoints: EquityPoint[] = crossObs
    .map((o: any) => ({ t: Date.parse(`${o.day}T23:59:59Z`), eq: Number(o.equity) }))
    .filter((p: EquityPoint) => Number.isFinite(p.t) && Number.isFinite(p.eq));
  const modelDExtraPoints: EquityPoint[] = crossObs
    .map((o: any) => ({ t: Date.parse(`${o.day}T23:59:59Z`), eq: Number(o.modelD) }))
    .filter((p: EquityPoint) => Number.isFinite(p.t) && Number.isFinite(p.eq));
  const breakoutExtraPoints: EquityPoint[] = (Array.isArray(breakoutSnapshots) ? breakoutSnapshots : [])
    .map((s: any) => ({ t: Number(s.timestamp), eq: Number(s.equity) }))
    .filter((p: EquityPoint) => Number.isFinite(p.t) && Number.isFinite(p.eq));
  const aiExtraPoints: EquityPoint[] = (Array.isArray(aiPilot?.snapshots) ? aiPilot.snapshots : [])
    .map((s: any) => ({ t: Number(s.timestamp), eq: Number(s.equity) }))
    .filter((p: EquityPoint) => Number.isFinite(p.t) && Number.isFinite(p.eq));

  const accountById: Record<string, { account: any; extra?: EquityPoint[] }> = {
    "cross20-long": { account: cross20, extra: crossExtraPoints },
    "model-d-long": { account: modelD, extra: modelDExtraPoints },
    "breakout-long": { account: breakout, extra: breakoutExtraPoints },
    "cross20-short": { account: shorts?.cross },
    "model-d-short": { account: shorts?.model },
    "breakout-short": { account: shorts?.breakout },
    "ai-pilot": { account: aiPilot, extra: aiExtraPoints },
  };

  for (const bot of bots) {
    const entry = accountById[bot.id];
    const acc = entry?.account;
    const lastReset = (acc?.archive ?? []).reduce(
      (latest: number, cycle: { source: string; recordedAt: number }) =>
        cycle.source === "reset" ? Math.max(latest, cycle.recordedAt) : latest,
      0
    );
    const fullCurve = buildBotEquityCurve({
      initialBalance: bot.initialBalance,
      currentEquity: bot.equity,
      startedAt: bot.startedAt,
      lastUpdated: bot.lastUpdated,
      trades: Array.isArray(acc?.tradeHistory) ? acc.tradeHistory : [],
      storedPoints: storedHistory?.[bot.id] ?? [],
      extraPoints: entry?.extra ?? [],
      now,
      fullResolution: true,
      historyStart: Math.max(acc?.startedAt ?? 0, lastReset),
    });
    bot.equityCurve = sampleEquityCurve(fullCurve);
    if (bot.equity !== null) {
      const curveDd = computeMaxDrawdownPctFromCurve(bot.initialBalance, fullCurve);
      const peak = Number(acc?.peakEquity);
      const currentDd = peak > 0 ? ((peak - bot.equity) / peak) * 100 : 0;
      bot.maxDrawdownPct = Number(Math.max(bot.maxDrawdownPct ?? 0, curveDd, currentDd).toFixed(2));
    }
  }

  const validStarts = bots.map((b) => b.startedAt).filter((v): v is number => v !== null);
  const startSpreadDays = validStarts.length >= 2
    ? Number(((Math.max(...validStarts) - Math.min(...validStarts)) / 86_400_000).toFixed(1))
    : 0;

  const buyHold24h = tickers.map((t) => ({
    symbol: t.symbol,
    price: t.lastPrice,
    change24hPct: Number(t.priceChangePercent.toFixed(2)),
  }));

  return NextResponse.json(
    {
      success: true,
      generatedAt: now,
      bots,
      differentStartDatesWarning: startSpreadDays >= 1,
      startSpreadDays,
      buyHold24h,
      independentAccountsNotice:
        "Каждый бот ведёт независимый виртуальный счёт на 10 000 USDT. Балансы нельзя суммировать как единый инвестиционный портфель.",
    },
    { headers: NO_CACHE }
  );
}
