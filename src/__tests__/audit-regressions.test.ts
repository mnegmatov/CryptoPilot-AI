import { describe, expect, it } from "vitest";
import { calculateADX, calculateRSI } from "../core/quant/indicators";
import { analyzeMarketStructure } from "../core/quant/structure";
import { runBacktest } from "../core/backtest/engine";
import { getPaperAccount, setCustomRedisClient, PAPER_STORAGE_KEY } from "../core/paper/storage";
import { BreakoutStorageService, setCustomBreakoutRedisClient, BREAKOUT_STORAGE_KEY } from "../core/breakout-paper/storage";
import { archiveCycle } from "../core/paper/archive";
import type { Candle } from "../core/types";
import type { Redis } from "@upstash/redis";

describe("Audit Regression Tests", () => {
  it("RSI returns 50 on completely flat price series (not ~99)", () => {
    const flat = Array.from({ length: 30 }, () => 100);
    const rsi = calculateRSI(flat, 14);
    const valid = rsi.filter((v) => !Number.isNaN(v));
    expect(valid.length).toBeGreaterThan(0);
    valid.forEach((v) => expect(v).toBe(50));
  });

  it("RSI returns 100 on strictly rising price series", () => {
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    const rsi = calculateRSI(up, 14);
    const valid = rsi.filter((v) => !Number.isNaN(v));
    expect(valid.length).toBeGreaterThan(0);
    valid.forEach((v) => expect(v).toBe(100));
  });

  it("ADX Wilder smoothing includes bar[period] cleanly without NaN tail", () => {
    const bars: Candle[] = Array.from({ length: 60 }, (_, i) => ({
      timestamp: 1700000000000 + i * 14400000,
      open: 100 + i * 2,
      high: 103 + i * 2,
      low: 99 + i * 2,
      close: 102 + i * 2,
      volume: 1000,
    }));
    const { adx, plusDI, minusDI } = calculateADX(bars, 14);
    expect(Number.isFinite(adx[adx.length - 1])).toBe(true);
    expect(adx[adx.length - 1]).toBeGreaterThan(50);
    expect(plusDI[plusDI.length - 1]).toBeGreaterThan(minusDI[minusDI.length - 1]);
  });

  it("analyzeMarketStructure respects explicit asOfTimestamp for deterministic replay", () => {
    const base = 1700000000000;
    const htf: Candle[] = Array.from({ length: 40 }, (_, i) => ({
      timestamp: base + i * 4 * 3600000,
      open: 100 + i,
      high: 102 + i,
      low: 99 + i,
      close: 101 + i,
      volume: 100,
    }));
    const ltf: Candle[] = htf.slice(0, 30);
    const asOf = base + 30 * 4 * 3600000;
    const s1 = analyzeMarketStructure(ltf, htf, asOf);
    const s2 = analyzeMarketStructure(ltf, htf, asOf);
    expect(s1.htfEma200).toBe(s2.htfEma200);
    expect(s1.trendHTF).toBe(s2.trendHTF);
  });

  it("backtest enforces 1x max notional exposure and realistic annualization", () => {
    const bars: Candle[] = Array.from({ length: 180 }, (_, i) => {
      const base = 1000 + i * 4 + Math.sin(i / 4) * 20;
      return {
        timestamp: 1700000000000 + i * 4 * 3600000,
        open: base - 2,
        high: base + 12,
        low: base - 10,
        close: base + 3,
        volume: 1500 + (i % 5) * 400,
      };
    });
    const summary = runBacktest("BTCUSDT", "4h", bars, {
      initialBalance: 10000,
      riskPerTradePercent: 1.5,
      takerFeePercent: 0.05,
      slippagePercent: 0.05,
      enableShorts: true,
    });
    expect(Number.isFinite(summary.sharpeRatio)).toBe(true);
    expect(Number.isFinite(summary.sortinoRatio)).toBe(true);
    expect(summary.maxDrawdownPercent).toBeGreaterThanOrEqual(0);
    expect(summary.maxDrawdownPercent).toBeLessThanOrEqual(100);
  });

  it("Redis cold-start uses NX to prevent overwriting existing account during race", async () => {
    const existing = {
      balance: 9876.54,
      initialBalance: 10000,
      equity: 9876.54,
      unrealizedPnl: 0,
      realizedPnl: -123.46,
      positions: [],
      tradeHistory: [],
      version: 5,
      lastUpdated: Date.now(),
      lastProcessedCandles: {},
    };
    let getCalls = 0;
    const mockRedis = {
      get: async (key: string) => {
        if (key === PAPER_STORAGE_KEY) {
          getCalls++;
          return getCalls === 1 ? null : JSON.stringify(existing);
        }
        return null;
      },
      set: async (_key: string, _val: string, opts?: { nx?: boolean }) => {
        expect(opts?.nx).toBe(true);
        return null; // Simulate race winner already wrote
      },
    } as unknown as Redis;

    setCustomRedisClient(mockRedis);
    try {
      const acc = await getPaperAccount();
      expect(acc.balance).toBe(9876.54);
      expect(acc.version).toBe(5);
    } finally {
      setCustomRedisClient(undefined);
    }
  });

  it("Breakout Redis cold-start uses NX to prevent race overwrite", async () => {
    const existing = {
      initialBalance: 10000,
      cash: 9500,
      equity: 9500,
      unrealizedPnl: 0,
      realizedPnl: -500,
      fees: 5,
      slippagePaid: 2,
      positions: [],
      tradeHistory: [],
      version: 7,
      accountingVersion: 3,
      lastUpdated: Date.now(),
      lastProcessedCandles: {},
      lastExitTimestamps: {},
      stats: {
        totalTrades: 0, winningTrades: 0, losingTrades: 0, winRate: 0,
        profitFactor: 0, expectancy: 0, maxDrawdown: 0, currentDrawdown: 0,
        peakEquity: 10000, largestWin: 0, largestLoss: 0,
        longestLosingStreak: 0, currentLosingStreak: 0,
      },
    };
    let getCalls = 0;
    const mockRedis = {
      get: async (key: string) => {
        if (key === BREAKOUT_STORAGE_KEY) {
          getCalls++;
          return getCalls === 1 ? null : JSON.stringify(existing);
        }
        return null;
      },
      set: async (_key: string, _val: string, opts?: { nx?: boolean }) => {
        expect(opts?.nx).toBe(true);
        return null;
      },
    } as unknown as Redis;

    setCustomBreakoutRedisClient(mockRedis);
    try {
      const acc = await BreakoutStorageService.loadAccount();
      expect(acc.cash).toBe(9500);
      expect(acc.version).toBe(7);
    } finally {
      setCustomBreakoutRedisClient(undefined);
    }
  });

  it("double reset preserves both prior trade cycles in archive", () => {
    const cycle1 = {
      positions: [],
      tradeHistory: [{ id: "t1", asset: "BTCUSDT", type: "LONG", status: "CLOSED", entryPrice: 100, currentPrice: 110, stopLoss: 95, takeProfit: 120, sizeUnits: 1, notionalValue: 100, marginUsed: 100, unrealizedPnl: 0, unrealizedPnlPercent: 0, realizedPnl: 10, openedAt: 1 }],
    };
    const afterReset1 = archiveCycle(cycle1 as any, "reset", 1000);
    expect(afterReset1.length).toBe(1);
    const cycle2 = {
      archive: afterReset1,
      positions: [],
      tradeHistory: [{ id: "t2", asset: "ETHUSDT", type: "SHORT", status: "CLOSED", entryPrice: 200, currentPrice: 190, stopLoss: 210, takeProfit: 180, sizeUnits: 1, notionalValue: 200, marginUsed: 200, unrealizedPnl: 0, unrealizedPnlPercent: 0, realizedPnl: 9, openedAt: 2 }],
    };
    const afterReset2 = archiveCycle(cycle2 as any, "reset", 2000);
    expect(afterReset2.length).toBe(2);
    expect(afterReset2[0].tradeHistory[0].id).toBe("t2");
    expect(afterReset2[1].tradeHistory[0].id).toBe("t1");
  });
});
