import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { verifyAdminAuthorization } from "@/core/security/admin-auth";
import {
  BREAKOUT_SNAPSHOTS_KEY,
  BREAKOUT_STORAGE_KEY,
  createInitialBreakoutAccount,
  BreakoutStorageService,
  setCustomBreakoutRedisClient,
} from "@/core/breakout-paper/storage";
import { evaluateBreakoutLevels, PAPER_BREAKOUT } from "@/core/breakout-paper/strategy";
import { BreakoutPaperService } from "@/core/breakout-paper/service";
import { generateModelDSignalFrom4hCandles } from "@/core/signals/generator";
import { PaperTradingWallet } from "@/core/paper/wallet";
import { PaperTradingService } from "@/core/paper/service";
import { replayCross, type ShadowAccount } from "@/core/paper/shadow";
import { createInitialAccount } from "@/core/paper/storage";
import type { Candle, TradingSignal } from "@/core/types";

const FOUR_HOURS_MS = 4 * 3600 * 1000;

function makeCandles(count: number, startPrice = 100, baseTime = 1700000000000): Candle[] {
  return Array.from({ length: count }, (_, i) => ({
    timestamp: baseTime + i * FOUR_HOURS_MS,
    open: startPrice,
    high: startPrice * 1.01,
    low: startPrice * 0.99,
    close: startPrice,
    volume: 1000,
  }));
}

function makeFakeRedis() {
  const store = new Map<string, string>();
  const del = vi.fn(async (key: string) => (store.delete(key) ? 1 : 0));
  return {
    store,
    del,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, opts?: { nx?: boolean }) => {
      if (opts?.nx && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    }),
    lpush: vi.fn(async () => 1),
    ltrim: vi.fn(async () => "OK"),
    lrange: vi.fn(async () => []),
  };
}

describe("Bot audit fixes", () => {
  const originalEnv = { ...process.env };
  const localTestStatePath = path.join(process.cwd(), "data", "breakout_paper_trading_state.json");
  const localTestSnapshotsPath = path.join(process.cwd(), "data", "breakout_paper_snapshots.json");

  beforeEach(() => {
    setCustomBreakoutRedisClient(null);
    if (fs.existsSync(localTestStatePath)) fs.unlinkSync(localTestStatePath);
    if (fs.existsSync(localTestSnapshotsPath)) fs.unlinkSync(localTestSnapshotsPath);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    setCustomBreakoutRedisClient(null);
    if (fs.existsSync(localTestStatePath)) fs.unlinkSync(localTestStatePath);
    if (fs.existsSync(localTestSnapshotsPath)) fs.unlinkSync(localTestSnapshotsPath);
    vi.restoreAllMocks();
  });

  it("verifyAdminAuthorization enforces header secrets in production and allows dev bypass locally", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.CRON_SECRET = "cron-secret-value";
    process.env.ADMIN_API_SECRET = "admin-secret-value";

    expect(
      verifyAdminAuthorization(new NextRequest("http://localhost/api/paper", { method: "POST" })).authorized
    ).toBe(false);

    expect(
      verifyAdminAuthorization(
        new NextRequest("http://localhost/api/paper?key=admin-secret-value", { method: "POST" })
      ).authorized
    ).toBe(false);

    const byCron = verifyAdminAuthorization(
      new NextRequest("http://localhost/api/paper", {
        method: "POST",
        headers: { authorization: "Bearer cron-secret-value" },
      })
    );
    expect(byCron).toEqual({ authorized: true, method: "cron_secret" });

    const byAdmin = verifyAdminAuthorization(
      new NextRequest("http://localhost/api/paper", {
        method: "POST",
        headers: { "x-admin-secret": "admin-secret-value" },
      })
    );
    expect(byAdmin).toEqual({ authorized: true, method: "admin_secret" });

    (process.env as Record<string, string | undefined>).NODE_ENV = "development";
    delete process.env.VERCEL;
    delete process.env.CRON_SECRET;
    delete process.env.ADMIN_API_SECRET;

    expect(
      verifyAdminAuthorization(new NextRequest("http://localhost/api/paper", { method: "POST" }))
    ).toEqual({ authorized: true, method: "dev_bypass" });
  });

  it("protects mutating bot API routes in production while keeping read routes open", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.CRON_SECRET = "prod-cron-secret";
    delete process.env.ADMIN_API_SECRET;

    const fakeRedis = makeFakeRedis();
    setCustomBreakoutRedisClient(fakeRedis as any);

    const { POST: postPaper } = await import("@/app/api/paper/route");
    const { GET: getBreakout, POST: postBreakout } = await import("@/app/api/breakout/route");
    const { GET: getSignalModelD, POST: postSignalModelD } = await import(
      "@/app/api/signal-model-d/route"
    );

    const paperPostRes = await postPaper(
      new NextRequest("http://localhost/api/paper", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.20" },
        body: JSON.stringify({ action: "RESET" }),
      })
    );
    expect(paperPostRes.status).toBe(401);

    const breakoutPostRes = await postBreakout(
      new NextRequest("http://localhost/api/breakout", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.21" },
        body: JSON.stringify({ action: "reset" }),
      })
    );
    expect(breakoutPostRes.status).toBe(401);

    const modelDExecGetRes = await getSignalModelD(
      new NextRequest("http://localhost/api/signal-model-d?symbol=BTCUSDT&execute=true", {
        headers: { "x-forwarded-for": "198.51.100.22" },
      })
    );
    expect(modelDExecGetRes.status).toBe(401);

    const modelDExecPostRes = await postSignalModelD(
      new NextRequest("http://localhost/api/signal-model-d?symbol=BTCUSDT&execute=true", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.23" },
      })
    );
    expect(modelDExecPostRes.status).toBe(401);

    const breakoutGetRes = await getBreakout();
    expect(breakoutGetRes.status).toBe(200);
  });

  it("archives closed trades across resets and preserves entry/exit timestamps", async () => {
    const fake = makeFakeRedis();
    setCustomBreakoutRedisClient(fake as any);
    const trade = {id:"t1",entryTimestamp:1700000000000,exitTimestamp:1700001000000,netPnl:10};
    fake.store.set(BREAKOUT_STORAGE_KEY, JSON.stringify({...createInitialBreakoutAccount(),tradeHistory:[trade]}));
    await BreakoutStorageService.resetAccount();
    await BreakoutStorageService.resetAccount();
    const account = await BreakoutStorageService.loadAccount();
    expect(account.tradeHistory).toEqual([]);
    expect(account.realizedPnl).toBe(0);
    expect(account.archive).toHaveLength(1);
    expect(account.archive?.[0].tradeHistory).toEqual([trade]);
  });

  it("BreakoutStorageService.resetAccount clears snapshots in both Redis and local file mode", async () => {
    const fakeRedis = makeFakeRedis();
    fakeRedis.store.set(BREAKOUT_SNAPSHOTS_KEY, '[{"equity":12068}]');
    setCustomBreakoutRedisClient(fakeRedis as any);

    await BreakoutStorageService.resetAccount();
    expect(fakeRedis.del).toHaveBeenCalledWith(BREAKOUT_SNAPSHOTS_KEY);
    expect(fakeRedis.store.has(BREAKOUT_SNAPSHOTS_KEY)).toBe(false);

    setCustomBreakoutRedisClient(null);
    fs.mkdirSync(path.dirname(localTestSnapshotsPath), { recursive: true });
    fs.writeFileSync(localTestSnapshotsPath, JSON.stringify([{ equity: 12068 }]), "utf-8");

    await BreakoutStorageService.resetAccount();
    expect(fs.existsSync(localTestSnapshotsPath)).toBe(false);
  });

  it("evaluateBreakoutLevels respects PAPER_BREAKOUT longOnly and emits no phantom SHORT", () => {
    const candles = makeCandles(30, 100);
    candles[29].low = 80;
    candles[29].volume = 2500;

    const levels = evaluateBreakoutLevels("BTCUSDT", candles, false, 0, PAPER_BREAKOUT);
    expect(levels.signal).toBeNull();
  });

  it("BreakoutPaperService enforces the 60m entry window and marks rejected signals processed", async () => {
    const baseTime = 1700000000000;
    const candles = makeCandles(30, 100, baseTime);
    candles[28].high = 120;
    candles[28].volume = 2500;

    const formingCandle: Candle = {
      timestamp: candles[28].timestamp + FOUR_HOURS_MS,
      open: 110,
      high: 112,
      low: 109,
      close: 111,
      volume: 500,
    };
    const feeds = {
      BTCUSDT: [...candles.slice(0, 29), formingCandle],
      ETHUSDT: makeCandles(30, 2000, baseTime),
      SOLUSDT: makeCandles(30, 50, baseTime),
    };
    const prices = { BTCUSDT: 111, ETHUSDT: 2000, SOLUSDT: 50 };

    // 1. After 60 minutes (at +75 min), entry must be skipped.
    vi.spyOn(Date, "now").mockReturnValue(formingCandle.timestamp + 75 * 60 * 1000);
    const lateReport = await BreakoutPaperService.executeCycle(PAPER_BREAKOUT, feeds, prices);
    expect(lateReport.account.positions).toHaveLength(0);

    // 2. Inside 60 minutes, if risk/cash blocks entry, breakout candle must still be marked processed.
    const account = await BreakoutStorageService.loadAccount();
    account.cash = 1;
    await BreakoutStorageService.saveAccount(account);

    vi.spyOn(Date, "now").mockReturnValue(formingCandle.timestamp + 15 * 60 * 1000);
    const blockedReport = await BreakoutPaperService.executeCycle(PAPER_BREAKOUT, feeds, prices);
    expect(blockedReport.account.positions).toHaveLength(0);
    expect(blockedReport.account.lastProcessedCandles.BTCUSDT).toBe(candles[28].timestamp);
  });

  it("generateModelDSignalFrom4hCandles defaults to Long-only and keeps opt-in shorts", () => {
    const baseTime = 1700000000000;
    const bars: Candle[] = Array.from({ length: 220 }, (_, i) => {
      const price = 200 - i * 0.4;
      return {
        timestamp: baseTime + i * FOUR_HOURS_MS,
        open: price,
        high: price + 2,
        low: price - 1,
        close: price,
        volume: 1000,
      };
    });
    // Force last completed candle (index 218) to wick above EMA20 and close below it
    bars[218].high = bars[218].close + 25;

    const longOnlySignal = generateModelDSignalFrom4hCandles("BTCUSDT", bars);
    expect(longOnlySignal.stance).toBe("WAIT");
    expect(longOnlySignal.invalidationConditions.some((msg) => msg.includes("Long-only"))).toBe(true);

    const withShorts = generateModelDSignalFrom4hCandles("BTCUSDT", bars, undefined, {
      enableShorts: true,
    });
    expect(withShorts.stance).toBe("SHORT");
  });

  it("PaperTradingWallet labels ratcheted SHORT trailing stops as TRAILING_STOP_HIT", () => {
    const wallet = new PaperTradingWallet(10000, false);
    const shortSignal: TradingSignal = {
      id: "sig_short_trail",
      asset: "BTCUSDT",
      timestamp: Date.now(),
      stance: "SHORT",
      type: "SHORT",
      currentPrice: 1000,
      entryRange: { min: 999, max: 1001, ideal: 1000 },
      stopLoss: 1050,
      stopLossPercentage: 5,
      takeProfitTargets: [
        { level: 1, price: 900, percentage: 10, rewardRisk: 2, description: "TP1" },
        { level: 2, price: 800, percentage: 20, rewardRisk: 4, description: "TP2" },
      ],
      riskRewardRatio: 2,
      confidenceScore: 80,
      recommendedRiskPercent: 1,
      invalidationConditions: [],
      technicalSummary: {} as any,
      marketStructure: {} as any,
      marketContext: {} as any,
      strategyVersion: "MODEL_D",
    };

    wallet.openPositionFromSignal(shortSignal, 1.0, "MARKET", {
      trailingStopType: "STRUCTURAL_SWING",
      swingTrailingBars: 2,
    });

    // Lower swing highs ratchet the SHORT trailing stop below initialStopLoss (1050)
    wallet.updateStructuralTrailingStop("BTCUSDT", [
      { low: 920, high: 980 },
      { low: 910, high: 970 },
    ]);

    const closed = wallet.updateMarketPrices("BTCUSDT", 985);
    expect(closed).toHaveLength(1);
    expect(closed[0].closeReason).toBe("TRAILING_STOP_HIT");
  });

  it("replayCross accepts crossovers at +35 minutes and skips them at +50 minutes", () => {
    const candleOpen = Math.floor(Date.now() / FOUR_HOURS_MS) * FOUR_HOURS_MS;
    const makeCrossBars = () =>
      Array.from({ length: 220 }, (_, i) => {
        const price = i >= 218 ? 105 : 100;
        return {
          timestamp: candleOpen - (219 - i) * FOUR_HOURS_MS,
          open: price,
          close: price,
          low: price - 1,
          high: price + 1,
          volume: 10,
        };
      });

    const acc35: ShadowAccount = { ...createInitialAccount(), signals: {}, startedAt: candleOpen };
    replayCross(acc35, { BTCUSDT: makeCrossBars() }, candleOpen + 35 * 60 * 1000);
    expect(acc35.positions).toHaveLength(1);
    expect(acc35.signals.BTCUSDT).toBe("OPENED");

    const acc50: ShadowAccount = { ...createInitialAccount(), signals: {}, startedAt: candleOpen };
    replayCross(acc50, { BTCUSDT: makeCrossBars() }, candleOpen + 50 * 60 * 1000);
    expect(acc50.positions).toHaveLength(0);
    expect(acc50.signals.BTCUSDT).toBe("SKIPPED");
  });

  it("rejects invalid symbol on /api/signal-model-d and disallows GET execution when authorized", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.CRON_SECRET = "prod-cron-secret";
    delete process.env.ADMIN_API_SECRET;

    const { GET: getSignalModelD } = await import("@/app/api/signal-model-d/route");

    const invalidRes = await getSignalModelD(
      new NextRequest("http://localhost/api/signal-model-d?symbol=../etc", {
        headers: { "x-forwarded-for": "198.51.100.40" },
      })
    );
    expect(invalidRes.status).toBe(400);

    const getExecAuthRes = await getSignalModelD(
      new NextRequest("http://localhost/api/signal-model-d?symbol=BTCUSDT&execute=true", {
        headers: {
          authorization: "Bearer prod-cron-secret",
          "x-forwarded-for": "198.51.100.41",
        },
      })
    );
    expect(getExecAuthRes.status).toBe(405);
    expect(getExecAuthRes.headers.get("Allow")).toBe("POST");
  });

  it("PaperTradingService.executeModelDAutoCycle normalizes symbol keys in lastProcessedCandles", async () => {
    const paperStatePath = path.join(process.cwd(), "data", "paper_trading_state.json");
    const hadState = fs.existsSync(paperStatePath);
    const originalState = hadState ? fs.readFileSync(paperStatePath, "utf-8") : null;

    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = "test";
      delete process.env.VERCEL;
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      delete process.env.KV_REST_API_URL;
      delete process.env.KV_REST_API_TOKEN;

      const { setCustomRedisClient } = await import("@/core/paper/storage");
      setCustomRedisClient(null);

      await PaperTradingService.resetAccount(10000);

      const baseTime = 1700000000000;
      const bars: Candle[] = Array.from({ length: 220 }, (_, i) => {
        const price = 100 + i * 0.4;
        return {
          timestamp: baseTime + i * FOUR_HOURS_MS,
          open: price,
          high: price + 1,
          low: price - 1,
          close: price,
          volume: 1000,
        };
      });
      // Force last completed candle (index 218) to pull back below EMA20 and close above it
      bars[218].low = bars[218].close - 25;

      const context = {
        fundingRate: 0.0001,
        openInterest: null,
        fearGreedIndex: 55,
        fearGreedSentiment: "Neutral",
        btcDominance: 55,
        marketRegime: "TRENDING_BULL" as const,
      };

      const first = await PaperTradingService.executeModelDAutoCycle("BTC/USDT", bars, context, true);
      expect(first.signal.stance).toBe("BUY");
      expect(first.account.lastProcessedCandles?.BTCUSDT).toBe(bars[218].timestamp);
      expect(first.account.lastProcessedCandles?.["BTC/USDT"]).toBeUndefined();

      const second = await PaperTradingService.executeModelDAutoCycle("BTCUSDT", bars, context, true);
      expect(second.skippedDuplicateCandle).toBe(true);
      expect(second.openedPosition).toBeUndefined();
    } finally {
      if (hadState && originalState !== null) {
        fs.writeFileSync(paperStatePath, originalState, "utf-8");
      } else if (fs.existsSync(paperStatePath)) {
        fs.unlinkSync(paperStatePath);
      }
    }
  });
});
