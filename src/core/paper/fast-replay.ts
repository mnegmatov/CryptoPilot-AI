import { runAiPilotCycleInMemory } from "../ai-pilot/engine";
import { createInitialAiPilotAccount } from "../ai-pilot/storage";
import { BreakoutPaperService } from "../breakout-paper/service";
import { createInitialBreakoutAccount } from "../breakout-paper/storage";
import { PAPER_BREAKOUT } from "../breakout-paper/strategy";
import type { BreakoutAccount } from "../breakout-paper/types";
import { generateModelDSignalFrom4hCandles } from "../signals/generator";
import type { Candle, MarketContextData } from "../types";
import { computeModelDTelemetry } from "./model-d-tracker";
import { replayCross, type ShadowAccount } from "./shadow";
import { createInitialAccount, type PersistentPaperAccount } from "./storage";
import { PaperTradingWallet } from "./wallet";

const FOUR_HOURS_MS = 14_400_000;
const WINDOW_BARS = 220;

export interface FastReplayOptions {
  warmupBars?: number;
  maxBars?: number;
  aiOnly?: boolean;
  funding?: Record<string, Array<{ timestamp: number; rate: number }>>;
}

export interface FastReplayBotSummary {
  botId: string;
  label: string;
  initialBalance: number;
  finalEquity: number;
  returnPct: number;
  closedTrades: number;
  openPositions: number;
  winRatePct: number;
  maxDrawdownPct: number;
  profitFactor: number;
}

function summarizeTradePnls(pnls: number[]): { winRatePct: number; profitFactor: number } {
  if (pnls.length === 0) return { winRatePct: 0, profitFactor: 0 };
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  for (const p of pnls) {
    if (p > 0) {
      wins += 1;
      grossWin += p;
    } else {
      grossLoss += Math.abs(p);
    }
  }
  const winRatePct = (wins / pnls.length) * 100;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99.9 : 0;
  return {
    winRatePct: Number(winRatePct.toFixed(1)),
    profitFactor: Number(profitFactor.toFixed(2)),
  };
}

function buildSummary(
  botId: string,
  label: string,
  initialBalance: number,
  finalEquity: number,
  pnls: number[],
  openPositions: number,
  maxDrawdownPct: number
): FastReplayBotSummary {
  const { winRatePct, profitFactor } = summarizeTradePnls(pnls);
  const returnPct = initialBalance > 0 ? ((finalEquity - initialBalance) / initialBalance) * 100 : 0;
  return {
    botId,
    label,
    initialBalance,
    finalEquity: Number(finalEquity.toFixed(2)),
    returnPct: Number(returnPct.toFixed(2)),
    closedTrades: pnls.length,
    openPositions,
    winRatePct,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    profitFactor,
  };
}

function buildModelDReplayContext(): MarketContextData {
  return {
    fearGreedIndex: null,
    fearGreedSentiment: null,
    fundingRate: null,
    marketRegime: "CHOPPY_RANGE",
  };
}

function trackDd(state: { peak: number; maxDd: number }, equity: number) {
  if (equity > state.peak) state.peak = equity;
  if (state.peak > 0) {
    const dd = ((state.peak - equity) / state.peak) * 100;
    if (dd > state.maxDd) state.maxDd = dd;
  }
}

function runModelDLongStep(
  account: PersistentPaperAccount,
  feeds: Record<string, Candle[]>
) {
  const wallet = new PaperTradingWallet(account, false);
  const context = buildModelDReplayContext();
  account.lastProcessedCandles ??= {};

  for (const [symbol, bars] of Object.entries(feeds)) {
    if (bars.length < 51) continue;
    const telemetry = computeModelDTelemetry(symbol, bars);
    const signal = generateModelDSignalFrom4hCandles(symbol, bars, context);
    const { closedPositions } = wallet.observeModelD(symbol, bars, telemetry.atr14);

    const lastClosedBarTs = bars[bars.length - 2]?.timestamp;
    const normSymbol = symbol.replace("/", "").toUpperCase();
    const prevProcessed = Math.max(
      account.lastProcessedCandles[normSymbol] ?? 0,
      account.lastProcessedCandles[symbol] ?? 0
    );
    const alreadyProcessed = lastClosedBarTs !== undefined && prevProcessed >= lastClosedBarTs;
    const hasOpenPosition = account.positions.some(
      (p) => p.asset.replace("/", "").toUpperCase() === normSymbol && p.status === "OPEN"
    );

    if (signal.stance === "BUY" && !alreadyProcessed) {
      if (lastClosedBarTs !== undefined) {
        account.lastProcessedCandles[normSymbol] = lastClosedBarTs;
      }
      if (!hasOpenPosition && closedPositions.length === 0) {
        wallet.openModelD(signal, bars[bars.length - 1]);
      }
    }
  }
}

/**
 * Completely offline, in-memory replay running the REAL TypeScript engines
 * for all 7 bots (+ AI Pilot ml_shadow_only baseline) on local 4H candle feeds.
 */
export async function runFastMultiBotReplay(
  feeds: Record<string, Candle[]>,
  options: FastReplayOptions = {}
): Promise<FastReplayBotSummary[]> {
  const symbols = Object.keys(feeds).filter((s) => (feeds[s]?.length ?? 0) >= 210);
  if (symbols.length === 0) return [];

  // Build timestamp maps and find common sorted timestamps
  const maps = symbols.map((sym) => new Map(feeds[sym].map((c) => [c.timestamp, c])));
  const baseTimestamps = feeds[symbols[0]].map((c) => c.timestamp);
  const commonTimestamps = baseTimestamps.filter((ts) => maps.every((m) => m.has(ts))).sort((a, b) => a - b);

  const warmupBars = Math.max(206, options.warmupBars ?? 210);
  if (commonTimestamps.length <= warmupBars) return [];

  // Determine contiguous window ending at the latest common bar
  const maxBars = options.maxBars && options.maxBars > 0 ? options.maxBars : commonTimestamps.length - warmupBars;
  const startIdx = Math.max(warmupBars, commonTimestamps.length - maxBars);

  const firstTs = commonTimestamps[startIdx];
  const modelDLong = createInitialAccount();
  modelDLong.lastUpdated = firstTs;
  const crossLong: ShadowAccount = { ...createInitialAccount(), startedAt: firstTs, signals: {} };
  const breakoutLong: BreakoutAccount = createInitialBreakoutAccount();
  const crossShort: ShadowAccount = { ...createInitialAccount(), startedAt: firstTs, signals: {} };
  const modelDShort: ShadowAccount = { ...createInitialAccount(), startedAt: firstTs, signals: {} };
  const breakoutShort: BreakoutAccount = createInitialBreakoutAccount();
  const aiFilter = createInitialAiPilotAccount(firstTs);
  aiFilter.filterMode = "ml_filter";
  const aiShadow = createInitialAiPilotAccount(firstTs);
  aiShadow.filterMode = "ml_shadow_only";

  const dd = {
    modelDLong: { peak: modelDLong.initialBalance, maxDd: 0 },
    crossLong: { peak: crossLong.initialBalance, maxDd: 0 },
    breakoutLong: { peak: breakoutLong.initialBalance, maxDd: 0 },
    crossShort: { peak: crossShort.initialBalance, maxDd: 0 },
    modelDShort: { peak: modelDShort.initialBalance, maxDd: 0 },
    breakoutShort: { peak: breakoutShort.initialBalance, maxDd: 0 },
    aiFilter: { peak: aiFilter.initialBalance, maxDd: 0 },
    aiShadow: { peak: aiShadow.initialBalance, maxDd: 0 },
  };

  // Pre-build aligned candle arrays for O(1) slicing
  const aligned: Record<string, Candle[]> = {};
  for (let s = 0; s < symbols.length; s++) {
    aligned[symbols[s]] = commonTimestamps.map((ts) => maps[s].get(ts)!);
  }

  const fundingIndices: Record<string, number> = {};
  const realDateNow = Date.now;
  try {
    for (let idx = startIdx; idx < commonTimestamps.length; idx++) {
      const barTs = commonTimestamps[idx];
      const sliceStart = Math.max(0, idx + 1 - WINDOW_BARS);

      // Verify window has strict 4H contiguity before feeding replayCross
      let contiguous = true;
      for (let k = sliceStart + 1; k <= idx; k++) {
        if (commonTimestamps[k] - commonTimestamps[k - 1] !== FOUR_HOURS_MS) {
          contiguous = false;
          break;
        }
      }
      if (!contiguous) continue;

      const stepFeeds: Record<string, Candle[]> = {};
      const recent60: Record<string, Candle[]> = {};
      const prices: Record<string, number> = {};
      for (const sym of symbols) {
        const completed = aligned[sym].slice(sliceStart, idx);
        const { open, timestamp } = aligned[sym][idx];
        const win = [...completed, { timestamp, open, high: open, low: open, close: open, volume: 0 }];
        stepFeeds[sym] = win;
        recent60[sym] = win.slice(-60);
        prices[sym] = win[win.length - 1].close;
      }

      Date.now = () => barTs;

      if (!options.aiOnly) {
        runModelDLongStep(modelDLong, stepFeeds);
        replayCross(crossLong, stepFeeds, barTs, "long");
        await BreakoutPaperService.executeCycle(PAPER_BREAKOUT, recent60, prices, breakoutLong);
        replayCross(crossShort, stepFeeds, barTs, "short");
        replayCross(modelDShort, stepFeeds, barTs, "model-short");
        await BreakoutPaperService.executeCycle(
          { ...PAPER_BREAKOUT, longOnly: false, shortOnly: true },
          recent60,
          prices,
          breakoutShort
        );
        trackDd(dd.modelDLong, modelDLong.equity);
        trackDd(dd.crossLong, crossLong.equity);
        trackDd(dd.breakoutLong, breakoutLong.equity);
        trackDd(dd.crossShort, crossShort.equity);
        trackDd(dd.modelDShort, modelDShort.equity);
        trackDd(dd.breakoutShort, breakoutShort.equity);
      }

      const fundingRates: Record<string, number> = {};
      for (const [sym, history] of Object.entries(options.funding ?? {})) {
        let index = fundingIndices[sym] ?? -1;
        while (index + 1 < history.length && history[index + 1].timestamp <= barTs) index++;
        fundingIndices[sym] = index;
        // Beyond the source's coverage, allow the engine's normal fallback.
        if (index >= 0 && barTs - history[index].timestamp <= 8 * 3_600_000) {
          fundingRates[sym] = history[index].rate;
        }
      }
      const cycle = { feeds: stepFeeds, now: barTs, fundingRates };
      runAiPilotCycleInMemory(aiFilter, cycle);
      runAiPilotCycleInMemory(aiShadow, cycle);
      trackDd(dd.aiFilter, aiFilter.equity);
      trackDd(dd.aiShadow, aiShadow.equity);
    }
  } finally {
    Date.now = realDateNow;
  }

  const summaries = [
    buildSummary(
      "model-d-long",
      "Cruise LONG",
      modelDLong.initialBalance,
      modelDLong.equity,
      modelDLong.tradeHistory.map((t) => t.realizedPnl),
      modelDLong.positions.filter((p) => p.status === "OPEN").length,
      dd.modelDLong.maxDd
    ),
    buildSummary(
      "cross20-long",
      "Vector LONG",
      crossLong.initialBalance,
      crossLong.equity,
      crossLong.tradeHistory.map((t) => t.realizedPnl),
      crossLong.positions.filter((p) => p.status === "OPEN").length,
      dd.crossLong.maxDd
    ),
    buildSummary(
      "breakout-long",
      "Afterburner LONG",
      breakoutLong.initialBalance,
      breakoutLong.equity,
      breakoutLong.tradeHistory.map((t) => t.netPnl),
      breakoutLong.positions.length,
      dd.breakoutLong.maxDd
    ),
    buildSummary(
      "cross20-short",
      "Vector SHORT",
      crossShort.initialBalance,
      crossShort.equity,
      crossShort.tradeHistory.map((t) => t.realizedPnl),
      crossShort.positions.filter((p) => p.status === "OPEN").length,
      dd.crossShort.maxDd
    ),
    buildSummary(
      "model-d-short",
      "Cruise SHORT",
      modelDShort.initialBalance,
      modelDShort.equity,
      modelDShort.tradeHistory.map((t) => t.realizedPnl),
      modelDShort.positions.filter((p) => p.status === "OPEN").length,
      dd.modelDShort.maxDd
    ),
    buildSummary(
      "breakout-short",
      "Afterburner SHORT",
      breakoutShort.initialBalance,
      breakoutShort.equity,
      breakoutShort.tradeHistory.map((t) => t.netPnl),
      breakoutShort.positions.length,
      dd.breakoutShort.maxDd
    ),
    buildSummary(
      "ai-pilot-ml-filter",
      "Autopilot (ml_filter)",
      aiFilter.initialBalance,
      aiFilter.equity,
      aiFilter.tradeHistory.map((t) => t.netPnl),
      aiFilter.positions.length,
      dd.aiFilter.maxDd
    ),
    buildSummary(
      "ai-pilot-ml-shadow",
      "Autopilot (ml_shadow_only)",
      aiShadow.initialBalance,
      aiShadow.equity,
      aiShadow.tradeHistory.map((t) => t.netPnl),
      aiShadow.positions.length,
      dd.aiShadow.maxDd
    ),
  ];
  return options.aiOnly ? summaries.filter((s) => s.botId.startsWith("ai-pilot-")) : summaries;
}
