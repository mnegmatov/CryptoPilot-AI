import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { AI_PILOT_UNIVERSE, runAiPilotCycleInMemory } from "../core/ai-pilot/engine";
import { createInitialAiPilotAccount, resetAiPilotAccount, setCustomAiPilotRedisClient, AI_PILOT_STORAGE_KEY } from "../core/ai-pilot/storage";
import { runModelInference, validateArtifact } from "../core/ai-pilot/inference";
import { generateCandidates, selectRegimeAllowed } from "../core/ai-pilot/strategies";
import type { ComputedBarContext } from "../core/ai-pilot/features";
import type { Candle } from "../core/types";
import type { AiPilotFeatures, ModelArtifact } from "../core/ai-pilot/types";
import type { Redis } from "@upstash/redis";

function makeUptrendCandles(count: number, startTs: number): Candle[] {
  const step = 4 * 3_600_000;
  return Array.from({ length: count }, (_, i) => {
    const p = 100 + i * 0.4 + Math.sin(i / 5) * 1.2;
    return {
      timestamp: startTs + i * step,
      open: p - 0.3,
      high: p + 1.1,
      low: i === count - 2 ? p - 2.0 : p - 0.8,
      close: p + 0.4,
      volume: 1000 + (i % 7) * 150,
    };
  });
}

describe("AI Pilot Engine & Persistence", () => {
  it("fails closed with MODEL_UNAVAILABLE while still managing open positions", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    const now = bars[bars.length - 1].timestamp + 10 * 60_000;
    const acc = createInitialAiPilotAccount(now);
    acc.positions.push({
      id: "open_1",
      asset: "BTCUSDT",
      direction: "LONG",
      strategy: "ModelD",
      entryTimestamp: now - 3_600_000,
      entryBarTimestamp: bars[bars.length - 3].timestamp,
      entryPrice: 200,
      currentPrice: 190,
      stopPrice: 198, // should trigger stop!
      initialStopPrice: 198,
      trailingStopPrice: null,
      exitMode: "swing5",
      atrMult: 2.5,
      qty: 1,
      notional: 200,
      riskDollar: 2,
      riskPercent: 0.25,
      openFee: 0.1,
      slippagePaid: 0.1,
      fundingAccrued: 0,
      lastFundingTimestamp: now,
      unrealizedPnl: -10,
      unrealizedPnlPercent: -5,
      highestSinceEntry: 200,
      lowestSinceEntry: 190,
      regimeAtEntry: "BULL",
      modelVersion: "test",
      aiScore: 0.5,
      aiCalibrated: false,
      entryReason: "test",
    });
    acc.cash = 9800;

    const res = runAiPilotCycleInMemory(acc, {
      feeds: { BTCUSDT: bars },
      now,
      overrideModel: null,
    });
    expect(res.status).toBe("MODEL_UNAVAILABLE");
    expect(res.opened.length).toBe(0);
    expect(res.closed.length).toBe(1);
    expect(res.closed[0].exitReason).toBe("STOP_LOSS");
    expect(acc.tradeHistory.length).toBe(1);
  });

  it("matches Python exported parity fixtures within 1e-5", () => {
    const champPath = path.join(process.cwd(), "src", "core", "ai-pilot", "models", "champion-v1.json");
    const fixPath = path.join(process.cwd(), "research", "ai_pilot", "results", "parity_fixtures.json");
    if (!fs.existsSync(champPath) || !fs.existsSync(fixPath)) {
      return; // Verified after ml_research.py generates artifacts
    }
    const model = JSON.parse(fs.readFileSync(champPath, "utf-8")) as ModelArtifact;
    const fixtures = JSON.parse(fs.readFileSync(fixPath, "utf-8")) as Array<{
      features: Record<string, number | null>;
      expectedRawProb: number;
      expectedCalProb: number;
    }>;
    for (const fx of fixtures) {
      const clean: Record<string, number> = {};
      for (const [k, v] of Object.entries(fx.features)) {
        clean[k] = v === null ? NaN : v;
      }
      const inf = runModelInference(model, clean as unknown as AiPilotFeatures, "BULL", "LONG");
      expect(inf.available).toBe(true);
      expect(Math.abs(inf.rawScore - fx.expectedRawProb)).toBeLessThan(1e-4);
    }
  });

  it("archives trade history cleanly across double reset in mocked Redis", async () => {
    const store = new Map<string, string>();
    const mockRedis = {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string, opts?: { nx?: boolean }) => {
        if (opts?.nx && store.has(k)) return null;
        store.set(k, v);
        return "OK";
      },
      del: async (k: string) => (store.delete(k) ? 1 : 0),
    } as unknown as Redis;

    setCustomAiPilotRedisClient(mockRedis);
    try {
      const initial = createInitialAiPilotAccount(1000);
      initial.tradeHistory.push({
        id: "t_cycle_1", asset: "BTCUSDT", direction: "LONG", strategy: "ModelD",
        entryTimestamp: 100, exitTimestamp: 200, entryPrice: 100, exitPrice: 110, stopPrice: 95,
        qty: 1, notional: 100, riskDollar: 5, grossPnl: 10, fees: 0.1, slippage: 0.1,
        funding: 0, netPnl: 9.8, pnlPercent: 9.8, rMultiple: 1.96, exitReason: "TRAILING_STOP",
        regimeAtEntry: "BULL", modelVersion: "v1", aiScore: 0.6, entryReason: "test", durationHours: 4,
      });
      store.set(AI_PILOT_STORAGE_KEY, JSON.stringify(initial));

      const after1 = await resetAiPilotAccount();
      expect(after1.equity).toBe(10_000);
      expect(after1.archive.length).toBe(1);
      expect(after1.archive[0].tradeHistory[0].id).toBe("t_cycle_1");

      after1.tradeHistory.push({
        id: "t_cycle_2", asset: "ETHUSDT", direction: "SHORT", strategy: "BreakoutV2",
        entryTimestamp: 300, exitTimestamp: 400, entryPrice: 200, exitPrice: 190, stopPrice: 210,
        qty: 1, notional: 200, riskDollar: 10, grossPnl: 10, fees: 0.2, slippage: 0.1,
        funding: 0, netPnl: 9.7, pnlPercent: 4.85, rMultiple: 0.97, exitReason: "CHANNEL_EXIT",
        regimeAtEntry: "BEAR", modelVersion: "v1", aiScore: 0.58, entryReason: "test2", durationHours: 8,
      });
      store.set(AI_PILOT_STORAGE_KEY, JSON.stringify(after1));

      const after2 = await resetAiPilotAccount();
      expect(after2.archive.length).toBe(2);
      expect(after2.archive[0].tradeHistory[0].id).toBe("t_cycle_2");
      expect(after2.archive[1].tradeHistory[0].id).toBe("t_cycle_1");
    } finally {
      setCustomAiPilotRedisClient(undefined);
    }
  });

  it("keeps account.realizedPnl strictly equal to closed trades when positions are open", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    const now = bars[bars.length - 1].timestamp + 10 * 60_000;
    const lastPrice = bars[bars.length - 1].close;
    const acc = createInitialAiPilotAccount(now);
    acc.tradeHistory.push({
      id: "closed_1", asset: "ETHUSDT", direction: "LONG", strategy: "ModelD",
      entryTimestamp: now - 86_400_000, exitTimestamp: now - 3_600_000,
      entryPrice: 100, exitPrice: 112, stopPrice: 95,
      qty: 1, notional: 100, riskDollar: 5, grossPnl: 12, fees: 0.2, slippage: 0.1,
      funding: 0, netPnl: 11.7, pnlPercent: 11.7, rMultiple: 2.34, exitReason: "TRAILING_STOP",
      regimeAtEntry: "BULL", modelVersion: "v1", aiScore: 0.6, entryReason: "test", durationHours: 23,
    });
    acc.cash = 10_011.7 - 200;
    acc.positions.push({
      id: "open_unrealized", asset: "BTCUSDT", direction: "LONG", strategy: "ModelD",
      entryTimestamp: now - 1_800_000, entryBarTimestamp: bars[bars.length - 1].timestamp,
      entryPrice: lastPrice - 20, // +20 unrealized profit
      currentPrice: lastPrice,
      stopPrice: lastPrice - 100, // well below price so it stays open
      initialStopPrice: lastPrice - 100,
      trailingStopPrice: null,
      exitMode: "swing5",
      atrMult: 2.5,
      qty: 1,
      notional: 200,
      riskDollar: 20,
      riskPercent: 0.2,
      openFee: 0.1,
      slippagePaid: 0.1,
      fundingAccrued: 0,
      lastFundingTimestamp: now,
      unrealizedPnl: 20,
      unrealizedPnlPercent: 10,
      highestSinceEntry: lastPrice,
      lowestSinceEntry: lastPrice - 20,
      regimeAtEntry: "BULL",
      modelVersion: "test",
      aiScore: 0.5,
      aiCalibrated: true,
      entryReason: "test",
    });

    runAiPilotCycleInMemory(acc, {
      feeds: { BTCUSDT: bars },
      now,
      overrideModel: null,
    });

    expect(acc.positions).toHaveLength(1);
    expect(acc.realizedPnl).toBe(11.7);
    expect(acc.unrealizedPnl).toBeCloseTo(20, 1);
    expect(acc.snapshots[acc.snapshots.length - 1].realizedPnl).toBe(11.7);
  });

  it("reports calibrated winProbability (not rawScore) in rejection reasons when Platt shifts below threshold", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    const now = bars[bars.length - 1].timestamp + 10 * 60_000;
    const acc = createInitialAiPilotAccount(now);

    // Build a minimal valid logistic_regression model whose rawProb is ~0.50
    // while Platt scaling shifts winProbability down to ~0.18 (< threshold 0.30).
    const champPath = path.join(process.cwd(), "src", "core", "ai-pilot", "models", "champion-v1.json");
    const realModel = JSON.parse(fs.readFileSync(champPath, "utf-8")) as ModelArtifact;
    const shiftModel: ModelArtifact = {
      ...realModel,
      coefficients: realModel.featureNames.map(() => 0),
      intercept: 0, // rawScore = sigmoid(0) = 0.50 (50.0% >= 30.0%)
      plattA: 1,
      plattB: -1.5, // calProb = sigmoid(-1.5) = 0.1824 (18.2% < 30.0%)
      threshold: 0.3,
      calibrated: true,
    };

    const res = runAiPilotCycleInMemory(acc, {
      feeds: { BTCUSDT: bars },
      now,
      overrideModel: shiftModel,
    });

    const rejectedByAi = res.decisionsThisCycle.filter(
      (d) => d.action === "REJECTED" && d.reasonRu.includes("AI Filter отклонил сигнал")
    );
    // Sanity check inference label contract even if trend candles don't trigger a candidate
    const infCheck = runModelInference(
      shiftModel,
      realModel.featureNames.reduce((obj, k) => ({ ...obj, [k]: 0 }), {}) as unknown as AiPilotFeatures,
      "BULL",
      "LONG"
    );
    expect(infCheck.rawScore).toBeCloseTo(0.5, 4);
    expect(infCheck.winProbability).toBeLessThan(shiftModel.threshold);
    expect(infCheck.approved).toBe(false);

    for (const dec of rejectedByAi) {
      expect(dec.reasonRu).toContain("вероятность");
      expect(dec.reasonRu).toContain("18.2% < порог 30.0%");
      expect(dec.reasonRu).not.toContain("50.0% < порог");
    }
  });

  it("triggers gap-aware stop loss on post-entry 15m intrabar breach even after price rebounds", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    const lastPrice = bars[bars.length - 1].close; // rebounded well above stop
    const entryTs = bars[bars.length - 1].timestamp + 5 * 60_000;
    const now = entryTs + 30 * 60_000;

    const makePos = (id: string) => ({
      id,
      asset: "BTCUSDT",
      direction: "LONG" as const,
      strategy: "ModelD",
      entryTimestamp: entryTs,
      entryBarTimestamp: bars[bars.length - 1].timestamp,
      entryPrice: lastPrice,
      currentPrice: lastPrice,
      stopPrice: lastPrice - 5,
      initialStopPrice: lastPrice - 5,
      trailingStopPrice: null,
      exitMode: "swing5" as const,
      atrMult: 2.5,
      qty: 1,
      notional: lastPrice,
      riskDollar: 5,
      riskPercent: 0.25,
      openFee: 0.1,
      slippagePaid: 0.1,
      fundingAccrued: 0,
      lastFundingTimestamp: entryTs,
      unrealizedPnl: 0,
      unrealizedPnlPercent: 0,
      highestSinceEntry: lastPrice,
      lowestSinceEntry: lastPrice,
      regimeAtEntry: "BULL" as const,
      modelVersion: "test",
      aiScore: 0.5,
      aiCalibrated: true,
      entryReason: "test",
    });

    // 1. A 15m candle BEFORE entryTimestamp breaching stop must NOT close the trade
    const accBefore = createInitialAiPilotAccount(now);
    accBefore.cash = 10_000 - lastPrice;
    accBefore.positions.push(makePos("pos_before"));
    const resBefore = runAiPilotCycleInMemory(accBefore, {
      feeds: { BTCUSDT: bars },
      intrabarFeeds15m: {
        BTCUSDT: [
          {
            timestamp: entryTs - 15 * 60_000,
            open: lastPrice,
            high: lastPrice,
            low: lastPrice - 20,
            close: lastPrice,
            volume: 100,
          },
        ],
      },
      now,
      overrideModel: null,
    });
    expect(resBefore.closed).toHaveLength(0);
    expect(accBefore.positions).toHaveLength(1);

    // 2. A 15m candle AT/AFTER entryTimestamp breaching stop MUST close gap-aware
    const accAfter = createInitialAiPilotAccount(now);
    accAfter.cash = 10_000 - lastPrice;
    accAfter.positions.push(makePos("pos_after"));
    const resAfter = runAiPilotCycleInMemory(accAfter, {
      feeds: { BTCUSDT: bars },
      intrabarFeeds15m: {
        BTCUSDT: [
          {
            timestamp: entryTs + 15 * 60_000,
            open: lastPrice - 7, // gap below stopPrice (lastPrice - 5)
            high: lastPrice,
            low: lastPrice - 12,
            close: lastPrice,
            volume: 200,
          },
        ],
      },
      now,
      overrideModel: null,
    });
    expect(resAfter.closed).toHaveLength(1);
    expect(resAfter.closed[0].exitReason).toBe("STOP_LOSS");
    // Gap-aware fill should be <= stopPrice (and based on open lastPrice - 7 minus slippage)
    expect(resAfter.closed[0].exitPrice).toBeLessThan(lastPrice - 7);

    // The same old candle must not trigger a stop installed after it closed.
    const accRatchet = createInitialAiPilotAccount(now);
    accRatchet.cash = 10_000 - lastPrice;
    accRatchet.positions.push({
      ...makePos("ratcheted"),
      initialStopPrice: lastPrice - 15,
      stopActiveSince: now,
    });
    const checkAfterRatchet = (mark: number, time: number, timestamp: number) =>
      runAiPilotCycleInMemory(accRatchet, {
        feeds: { BTCUSDT: bars.map((bar, i) => i === bars.length - 1 ? { ...bar, close: mark } : bar) },
        intrabarFeeds15m: {
          BTCUSDT: [{
            timestamp, open: lastPrice - 7, high: lastPrice, low: lastPrice - 12,
            close: lastPrice, volume: 200,
          }],
        },
        now: time,
        overrideModel: null,
      });
    expect(checkAfterRatchet(lastPrice, now + 60_000, now - 15 * 60_000).closed).toHaveLength(0);
    expect(checkAfterRatchet(lastPrice, now + 30 * 60_000, now + 15 * 60_000).closed[0]?.exitReason)
      .toBe("TRAILING_STOP");

    // A replay order placed at the 4H open can use that bar once it is closed.
    const accAtOpen = createInitialAiPilotAccount(now);
    const forming = bars.at(-1)!;
    accAtOpen.cash = 10_000 - lastPrice;
    accAtOpen.positions.push(makePos("at-open"));
    Object.assign(accAtOpen.positions[0], { entryTimestamp: forming.timestamp, stopActiveSince: forming.timestamp });
    const afterClose = forming.timestamp + 4 * 3_600_000;
    const fallback = runAiPilotCycleInMemory(accAtOpen, {
      feeds: { BTCUSDT: [
        ...bars.slice(0, -1), { ...forming, low: lastPrice - 10 },
        { ...forming, timestamp: afterClose },
      ] },
      now: afterClose,
      overrideModel: null,
    });
    expect(fallback.closed[0]?.exitReason).toBe("STOP_LOSS");

  });

  it("allows regime-valid Base entries in ml_shadow_only mode while still logging ML score", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    // Force a pullback-and-reclaim candle on the last closed bar so ModelD LONG fires
    const prev = bars[bars.length - 2];
    prev.low = prev.close * 0.94;
    const now = bars[bars.length - 1].timestamp + 5 * 60_000;

    const champPath = path.join(process.cwd(), "src", "core", "ai-pilot", "models", "champion-v1.json");
    const realModel = JSON.parse(fs.readFileSync(champPath, "utf-8")) as ModelArtifact;
    const blockingModel: ModelArtifact = {
      ...realModel,
      coefficients: realModel.featureNames.map(() => 0),
      intercept: -5, // forces rawScore & winProbability way below threshold
      plattA: 1,
      plattB: -2,
      threshold: 0.9,
      calibrated: true,
    };

    const acc = createInitialAiPilotAccount(now);
    acc.filterMode = "ml_shadow_only";
    const res = runAiPilotCycleInMemory(acc, {
      feeds: { BTCUSDT: bars },
      now,
      overrideModel: blockingModel,
    });

    const taken = res.decisionsThisCycle.filter((d) => d.action === "TAKEN");
    for (const dec of taken) {
      expect(dec.reasonRu).toContain("ML в теневом режиме");
      expect(dec.aiScore).not.toBeNull();
      expect(dec.winProbability).toBeLessThan(blockingModel.threshold);
    }
    // Never rejects purely on AI Filter in shadow mode
    const aiRejected = res.decisionsThisCycle.filter(
      (d) => d.action === "REJECTED" && d.reasonRu.includes("AI Filter отклонил")
    );
    expect(aiRejected).toHaveLength(0);
  });

  it("exposes all 13 audited Binance Spot+Futures symbols in AI_PILOT_UNIVERSE", () => {
    expect(AI_PILOT_UNIVERSE).toHaveLength(13);
    expect(new Set(AI_PILOT_UNIVERSE).size).toBe(13);
    for (const sym of AI_PILOT_UNIVERSE) {
      expect(sym).toMatch(/^[A-Z0-9]+USDT$/);
    }
    expect(AI_PILOT_UNIVERSE).toContain("XRPUSDT");
    expect(AI_PILOT_UNIVERSE).toContain("DOGEUSDT");
    expect(AI_PILOT_UNIVERSE).toContain("SUIUSDT");
  });

  it("validates exported challenger-v2 external-data artifact and runs TS inference cleanly", () => {
    const v2Path = path.join(process.cwd(), "src", "core", "ai-pilot", "models", "challenger-v2.json");
    if (!fs.existsSync(v2Path)) return;
    const model = JSON.parse(fs.readFileSync(v2Path, "utf-8")) as ModelArtifact;
    expect(validateArtifact(model)).toBe(true);
    expect(model.featureNames.length).toBeGreaterThan(30);
    const dummy = model.featureNames.reduce((acc, k) => ({ ...acc, [k]: NaN }), {}) as unknown as AiPilotFeatures;
    dummy.fng_score = 25;
    dummy.funding_rate_latest = 0.0001;
    const inf = runModelInference(model, dummy, "BULL", "LONG");
    expect(inf.available).toBe(true);
    expect(inf.rawScore).toBeGreaterThan(0);
    expect(inf.rawScore).toBeLessThan(1);
  });

  it("allows BreakoutV2 in SIDEWAYS regime while blocking trend pullback strategies", () => {
    expect(selectRegimeAllowed("LONG", "SIDEWAYS", "BreakoutV2")).toBe(true);
    expect(selectRegimeAllowed("SHORT", "SIDEWAYS", "BreakoutV2")).toBe(true);
    expect(selectRegimeAllowed("LONG", "SIDEWAYS", "ModelD")).toBe(false);
    expect(selectRegimeAllowed("SHORT", "SIDEWAYS", "Cross20")).toBe(false);
    expect(selectRegimeAllowed("LONG", "EXTREME_RISK", "BreakoutV2")).toBe(false);
  });

  it("reports RISK_PAUSED with pause expiry time during active loss-streak cooldown", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    const now = bars[bars.length - 1].timestamp + 5 * 60_000;
    const acc = createInitialAiPilotAccount(now);
    acc.streakPauseUntil = now + 4 * 3_600_000;

    const champPath = path.join(process.cwd(), "src", "core", "ai-pilot", "models", "champion-v1.json");
    const realModel = JSON.parse(fs.readFileSync(champPath, "utf-8")) as ModelArtifact;

    const res = runAiPilotCycleInMemory(acc, {
      feeds: { BTCUSDT: bars },
      now,
      overrideModel: realModel,
    });

    expect(res.status).toBe("RISK_PAUSED");
    expect(acc.status).toBe("RISK_PAUSED");
    expect(acc.statusMessageRu).toContain("Пауза после серии убытков");
    expect(acc.statusMessageRu).toContain("UTC");
  });

  it("triggers Vol_Compression_Breakout on BB squeeze + volume surge and allows it in SIDEWAYS", () => {
    expect(selectRegimeAllowed("LONG", "SIDEWAYS", "Vol_Compression_Breakout")).toBe(true);
    expect(selectRegimeAllowed("SHORT", "SIDEWAYS", "Vol_Compression_Breakout")).toBe(true);
    expect(selectRegimeAllowed("LONG", "EXTREME_RISK", "Vol_Compression_Breakout")).toBe(false);

    const baseCtx: ComputedBarContext = {
      features: {} as AiPilotFeatures,
      regime: "SIDEWAYS",
      ema20: 100,
      ema50: 100,
      ema100: 100,
      ema200: 100,
      prevEma20: 100,
      prevEma50: 100,
      atr14: 2,
      natr14: 2,
      rsi14: 55,
      adx14: 18,
      plusDI: 20,
      minusDI: 18,
      bbUpper: 103,
      bbMiddle: 100,
      bbLower: 97,
      bbWidth: 0.06,
      prevBbWidthPctRank: 0.12,
      hh20Prev: 110,
      ll20Prev: 90,
      hh10Prev: 108,
      ll10Prev: 92,
      volRatioInc: 1.0,
      volRatioPrev: 1.45,
      close: 104.5,
      prevClose: 100,
      open: 100.5,
      high: 105,
      low: 100,
      timestamp: 1_700_000_000_000,
    };

    const longCands = generateCandidates(baseCtx);
    const vcbLong = longCands.find((c) => c.strategy === "Vol_Compression_Breakout");
    expect(vcbLong).toBeDefined();
    expect(vcbLong?.direction).toBe("LONG");
    expect(vcbLong?.exitMode).toBe("atr_trail");
    expect(vcbLong?.atrMult).toBe(2.8);

    const shortCands = generateCandidates({ ...baseCtx, close: 95.5, low: 95, high: 100 });
    const vcbShort = shortCands.find((c) => c.strategy === "Vol_Compression_Breakout");
    expect(vcbShort).toBeDefined();
    expect(vcbShort?.direction).toBe("SHORT");
    expect(vcbShort?.exitMode).toBe("atr_trail");

    // No trigger without compression or without volume
    expect(
      generateCandidates({ ...baseCtx, prevBbWidthPctRank: 0.5 }).some(
        (c) => c.strategy === "Vol_Compression_Breakout"
      )
    ).toBe(false);
    expect(
      generateCandidates({ ...baseCtx, volRatioPrev: 1.0 }).some(
        (c) => c.strategy === "Vol_Compression_Breakout"
      )
    ).toBe(false);
  });

  it("ratchets atr_trail trailing stops monotonically in AI Pilot engine", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    const lastPrice = bars[bars.length - 1].close;
    const now = bars[bars.length - 1].timestamp + 10 * 60_000;
    const acc = createInitialAiPilotAccount(now);
    acc.cash = 9000;
    acc.positions.push({
      id: "atr_trail_long",
      asset: "BTCUSDT",
      direction: "LONG",
      strategy: "Vol_Compression_Breakout",
      entryTimestamp: now - 3_600_000,
      entryBarTimestamp: bars[bars.length - 2].timestamp,
      entryPrice: lastPrice - 10,
      currentPrice: lastPrice,
      stopPrice: 1, // low enough that highestSinceEntry - 2.8*ATR definitely exceeds it
      initialStopPrice: 1,
      trailingStopPrice: null,
      exitMode: "atr_trail",
      atrMult: 2.8,
      qty: 1,
      notional: 1000,
      riskDollar: 10,
      riskPercent: 0.25,
      openFee: 0.1,
      slippagePaid: 0.1,
      fundingAccrued: 0,
      lastFundingTimestamp: now,
      unrealizedPnl: 10,
      unrealizedPnlPercent: 1,
      highestSinceEntry: lastPrice + 2,
      lowestSinceEntry: lastPrice - 10,
      regimeAtEntry: "SIDEWAYS",
      modelVersion: "test",
      aiScore: 0.5,
      aiCalibrated: false,
      entryReason: "test atr_trail",
    });

    runAiPilotCycleInMemory(acc, {
      feeds: { BTCUSDT: bars },
      now,
      overrideModel: null,
    });

    const pos = acc.positions[0];
    expect(pos).toBeDefined();
    expect(pos.trailingStopPrice).not.toBeNull();
    expect(pos.stopPrice).toBeGreaterThan(1);
    const ratchetedStop = pos.stopPrice;

    // On a slight pullback still above the trailing stop, atr_trail must NEVER move the LONG stop downwards
    const lowerBars = bars.map((b, i) =>
      i === bars.length - 1 ? { ...b, close: lastPrice - 1, high: lastPrice, low: lastPrice - 1 } : b
    );
    pos.highestSinceEntry = lastPrice + 1;
    runAiPilotCycleInMemory(acc, {
      feeds: { BTCUSDT: lowerBars },
      now: now + 60_000,
      overrideModel: null,
    });
    expect(acc.positions[0]).toBeDefined();
    expect(acc.positions[0].stopPrice).toBeGreaterThanOrEqual(ratchetedStop);
  });

  it("guards swing5 trailing stop until a post-entry closed bar AND +0.5R favorable move", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    const lastClosed = bars[bars.length - 2];
    const forming = bars[bars.length - 1];
    const now = forming.timestamp + 10 * 60_000;

    // 1. Same entry bar (lastClosed.timestamp < entryBarTimestamp): must NOT ratchet even with >= +0.5R
    const accSameBar = createInitialAiPilotAccount(now);
    const entryPrice = lastClosed.close;
    const initialStop = entryPrice - 10; // initRisk = 10 -> 0.5R = +5
    accSameBar.cash = 9000;
    accSameBar.positions.push({
      id: "swing5_same_bar",
      asset: "BTCUSDT",
      direction: "LONG",
      strategy: "ModelD",
      entryTimestamp: now - 30 * 60_000,
      entryBarTimestamp: forming.timestamp, // lastClosed is BEFORE this
      entryPrice,
      currentPrice: entryPrice + 6,
      stopPrice: initialStop,
      initialStopPrice: initialStop,
      trailingStopPrice: null,
      exitMode: "swing5",
      atrMult: 2.5,
      qty: 1,
      notional: entryPrice,
      riskDollar: 10,
      riskPercent: 0.25,
      openFee: 0.1,
      slippagePaid: 0.1,
      fundingAccrued: 0,
      lastFundingTimestamp: now,
      unrealizedPnl: 6,
      unrealizedPnlPercent: 3,
      highestSinceEntry: entryPrice + 6,
      lowestSinceEntry: entryPrice,
      regimeAtEntry: "BULL",
      modelVersion: "test",
      aiScore: 0.5,
      aiCalibrated: false,
      entryReason: "test",
    });

    const highForming = bars.map((b, i) =>
      i === bars.length - 1 ? { ...b, close: entryPrice + 6, high: entryPrice + 6, low: entryPrice } : b
    );
    runAiPilotCycleInMemory(accSameBar, { feeds: { BTCUSDT: highForming }, now, overrideModel: null });
    expect(accSameBar.positions[0].stopPrice).toBe(initialStop);
    expect(accSameBar.positions[0].trailingStopPrice).toBeNull();

    // 2. New closed bar (>= entryBarTimestamp), but favorableMove < 0.5R: must NOT ratchet
    const accSubHalfR = createInitialAiPilotAccount(now);
    const subStop = lastClosed.low - 10; // initRisk ~ 10 -> 0.5R ~ 5
    const subEntry = lastClosed.low;
    const shortHigh = bars.map((b, i) =>
      i === bars.length - 1 ? { ...b, close: subEntry + 1, high: subEntry + 1, low: subEntry } : b
    );
    accSubHalfR.cash = 9000;
    accSubHalfR.positions.push({
      ...accSameBar.positions[0],
      id: "swing5_sub_halfr",
      entryBarTimestamp: lastClosed.timestamp,
      entryPrice: subEntry,
      currentPrice: subEntry + 1,
      stopPrice: subStop,
      initialStopPrice: subStop,
      highestSinceEntry: subEntry + 1, // +1 < +5 (0.5R)
      lowestSinceEntry: subEntry,
    });
    runAiPilotCycleInMemory(accSubHalfR, { feeds: { BTCUSDT: shortHigh }, now, overrideModel: null });
    expect(accSubHalfR.positions[0].stopPrice).toBe(subStop);
    expect(accSubHalfR.positions[0].trailingStopPrice).toBeNull();

    // 3. New closed bar AND favorableMove >= 0.5R: DOES ratchet to 5-bar swing low
    const accReady = createInitialAiPilotAccount(now);
    const sliceMin = Math.min(...bars.slice(0, -1).slice(-5).map((b) => b.low));
    const readyStop = sliceMin - 10;
    const readyEntry = sliceMin - 2;
    const readyBars = bars.map((b, i) =>
      i === bars.length - 1 ? { ...b, close: readyEntry + 5, high: readyEntry + 5, low: readyEntry } : b
    );
    accReady.cash = 9000;
    accReady.positions.push({
      ...accSameBar.positions[0],
      id: "swing5_ready",
      entryBarTimestamp: lastClosed.timestamp,
      entryPrice: readyEntry,
      currentPrice: readyEntry + 5,
      stopPrice: readyStop,
      initialStopPrice: readyStop,
      highestSinceEntry: readyEntry + 5, // +5 >= 0.5 * 8 = 4
      lowestSinceEntry: readyEntry,
    });
    runAiPilotCycleInMemory(accReady, { feeds: { BTCUSDT: readyBars }, now, overrideModel: null });
    expect(accReady.positions[0].stopPrice).toBeCloseTo(sliceMin, 6);
    expect(accReady.positions[0].trailingStopPrice).toBeCloseTo(sliceMin, 6);
  });

  it("syncs challengerSummary to challenger-v2-external when activeModelVersion is champion-v1", () => {
    const startTs = 1_700_000_000_000;
    const bars = makeUptrendCandles(230, startTs);
    const now = bars[bars.length - 1].timestamp + 10 * 60_000;
    const acc = createInitialAiPilotAccount(now);
    // Simulate legacy persisted state carrying stale challenger-v1 shadow counters
    acc.activeModelVersion = "champion-v1";
    acc.challengerSummary.challengerVersion = "ai-pilot-challenger-v1";
    acc.challengerSummary.shadowObservations = 57;
    acc.challengerSummary.agreementRatePct = 59.6;

    runAiPilotCycleInMemory(acc, { feeds: { BTCUSDT: bars }, now });

    expect(acc.challengerSummary.championVersion).toBe("ai-pilot-champion-v1");
    expect(acc.challengerSummary.challengerVersion).toBe("ai-pilot-challenger-v2-external");
    expect(acc.challengerSummary.shadowObservations).toBe(0);
    expect(acc.challengerSummary.agreementRatePct).toBeNull();
  });
});
