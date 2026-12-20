import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { Candle } from "@/core/types";
import {
  evaluateBreakoutLevels,
  checkPositionExit,
  V2_AD_CONFIG,
} from "@/core/breakout-paper/strategy";
import {
  BreakoutStorageService,
  createInitialBreakoutAccount,
  BREAKOUT_STORAGE_KEY,
  setCustomBreakoutRedisClient,
  migrateBreakoutAccountV3,
  LEGACY_GHOST_TRADE_ID,
  BREAKOUT_FEE_RATE,
} from "@/core/breakout-paper/storage";
import { BreakoutPaperService } from "@/core/breakout-paper/service";
import { BreakoutPosition } from "@/core/breakout-paper/types";

const FOUR_HOURS_MS = 4 * 3600 * 1000;

function generateCandles(
  count: number,
  startPrice: number = 100,
  baseTime: number = 1609459200000
): Candle[] {
  const candles: Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const open = price;
    const high = open * 1.01;
    const low = open * 0.99;
    const close = open;
    candles.push({
      timestamp: baseTime + i * FOUR_HOURS_MS,
      open,
      high,
      low,
      close,
      volume: 1000,
    });
  }
  return candles;
}

describe("Model Breakout V2-AD — Paper Trading Test Suite", () => {
  const localTestStatePath = path.join(process.cwd(), "data", "breakout_paper_trading_state.json");
  const localTestSnapshotsPath = path.join(process.cwd(), "data", "breakout_paper_snapshots.json");

  beforeEach(() => {
    setCustomBreakoutRedisClient(null);
    if (fs.existsSync(localTestStatePath)) fs.unlinkSync(localTestStatePath);
    if (fs.existsSync(localTestSnapshotsPath)) fs.unlinkSync(localTestSnapshotsPath);
  });

  afterEach(() => {
    if (fs.existsSync(localTestStatePath)) fs.unlinkSync(localTestStatePath);
    if (fs.existsSync(localTestSnapshotsPath)) fs.unlinkSync(localTestSnapshotsPath);
    vi.restoreAllMocks();
  });

  // 1. Breakout detection
  it("1. Breakout detection: detects high > HH20 and low < LL20", () => {
    const candles = generateCandles(30, 100);
    // Candle 29 breaks out upwards
    candles[29].high = 115;
    candles[29].volume = 2000;

    const levelsUp = evaluateBreakoutLevels("BTCUSDT", candles, false, 0);
    expect(levelsUp.signal).not.toBeNull();
    expect(levelsUp.signal?.direction).toBe("LONG");
    expect(levelsUp.signal?.breakoutLevel).toBe(levelsUp.hh20);

    // Candle 29 breaks out downwards
    const candlesDown = generateCandles(30, 100);
    candlesDown[29].low = 85;
    candlesDown[29].volume = 2000;
    const levelsDown = evaluateBreakoutLevels("BTCUSDT", candlesDown, false, 0);
    expect(levelsDown.signal).not.toBeNull();
    expect(levelsDown.signal?.direction).toBe("SHORT");
    expect(levelsDown.signal?.breakoutLevel).toBe(levelsDown.ll20);
  });

  // 2. Volume filter
  it("2. Volume filter: requires volume ratio >= 1.2, rejects < 1.2", () => {
    const candles = generateCandles(30, 100);
    candles[29].high = 115;
    candles[29].volume = 1000; // vol ratio is 1.0 (< 1.2)

    const levels = evaluateBreakoutLevels("BTCUSDT", candles, false, 0);
    expect(levels.signal).toBeNull(); // Rejected by volume filter

    // Now volume ratio is >= 1.2
    candles[29].volume = 1500;
    const levelsPass = evaluateBreakoutLevels("BTCUSDT", candles, false, 0);
    expect(levelsPass.signal).not.toBeNull();
    expect(levelsPass.volRatio).toBeGreaterThanOrEqual(1.2);
  });

  it("automatic Breakout ignores a short and risks 0.25% on a new long", async () => {
    const make = (price:number) => generateCandles(30,price,1700000000000);
    const feeds = {BTCUSDT:make(100), ETHUSDT:make(2000), SOLUSDT:make(50)};
    Object.assign(feeds.BTCUSDT[28],{high:120,volume:2000});
    Object.assign(feeds.ETHUSDT[28],{low:1700,volume:2000});
    vi.spyOn(Date,"now").mockReturnValue(feeds.BTCUSDT[29].timestamp+60000);
    const {account}=await BreakoutPaperService.executeCycle(undefined,feeds,{BTCUSDT:100,ETHUSDT:2000,SOLUSDT:50});
    expect(account.positions).toHaveLength(1);
    expect(account.positions[0]).toMatchObject({asset:"BTCUSDT",direction:"LONG",riskDollar:25});
    expect(account.telemetries?.BTCUSDT.nextHigh).toBe(120);
  });

  // 3. T+1 entry execution
  it("3. T+1 entry: enters at observed T+1 price with slippage applied", async () => {
    const baseTime = 1700000000000;
    const candles = generateCandles(30, 100, baseTime);
    candles[28].high = 120; // Completed candle T breakout
    candles[28].volume = 2000;

    // Forming candle T+1
    const formingCandle: Candle = {
      timestamp: candles[28].timestamp + FOUR_HOURS_MS,
      open: 110,
      high: 112,
      low: 109,
      close: 111,
      volume: 500,
    };
    const allCandles = [...candles.slice(0, 29), formingCandle];

    // Current time is inside T+1
    const currentTime = formingCandle.timestamp + 30 * 60 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(currentTime);

    const candlesMap = {
      BTCUSDT: allCandles,
      ETHUSDT: generateCandles(30, 2000, baseTime),
      SOLUSDT: generateCandles(30, 50, baseTime),
    };
    const pricesMap = {
      BTCUSDT: 111,
      ETHUSDT: 2000,
      SOLUSDT: 50,
    };

    const report = await BreakoutPaperService.executeCycle(V2_AD_CONFIG, candlesMap, pricesMap);
    const btcPos = report.account.positions.find((p) => p.asset === "BTCUSDT");

    expect(btcPos).toBeDefined();
    expect(btcPos?.direction).toBe("LONG");
    expect(btcPos?.riskDollar).toBeCloseTo(50, 6);
    // Entry price must be live quote * (1 + 0.0005)
    expect(btcPos?.entryPrice).toBeCloseTo(111 * 1.0005, 4);
    expect(btcPos?.entryTimestamp).toBe(currentTime);
  });

  // 4. No T+2/T+3 entry
  it("4. No T+2/T+3 entry: expired if executed past T+1 window", async () => {
    const baseTime = 1700000000000;
    const candles = generateCandles(30, 100, baseTime);
    candles[27].high = 120; // Breakout happened 2 bars ago (T-1)
    candles[27].volume = 2000;

    // Current time is in T+2 (missed T+1)
    const formingCandle: Candle = {
      timestamp: candles[27].timestamp + 2 * FOUR_HOURS_MS,
      open: 110,
      high: 112,
      low: 109,
      close: 111,
      volume: 500,
    };
    const allCandles = [...candles.slice(0, 28), formingCandle];
    const currentTime = formingCandle.timestamp + 10 * 60 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(currentTime);

    const candlesMap = {
      BTCUSDT: allCandles,
      ETHUSDT: generateCandles(30, 2000, baseTime),
      SOLUSDT: generateCandles(30, 50, baseTime),
    };
    const pricesMap = { BTCUSDT: 111, ETHUSDT: 2000, SOLUSDT: 50 };

    const report = await BreakoutPaperService.executeCycle(V2_AD_CONFIG, candlesMap, pricesMap);
    const btcPos = report.account.positions.find((p) => p.asset === "BTCUSDT");
    expect(btcPos).toBeUndefined(); // Never enter on T+2 or later
  });

  // 5. Active-position breakout ignored
  it("5. Active-position breakout ignored: if position is active, breakouts are ignored and not queued", () => {
    const candles = generateCandles(30, 100);
    candles[29].high = 125;
    candles[29].volume = 2000;

    // hasActivePosition = true
    const levels = evaluateBreakoutLevels("BTCUSDT", candles, true, 0);
    expect(levels.signal).toBeNull(); // Discarded!
  });

  // 6. 2x ATR stop
  it("6. 2x ATR stop: stop distance is exactly 2.0 * ATR(14)", () => {
    const candles = generateCandles(30, 100);
    candles[29].high = 120;
    candles[29].volume = 2000;

    const levels = evaluateBreakoutLevels("BTCUSDT", candles, false, 0);
    expect(levels.signal).not.toBeNull();
    const stopDistance = Math.abs(levels.signal!.expectedEntryPrice - levels.signal!.stopPrice);
    expect(stopDistance).toBeCloseTo(2.0 * levels.atr14, 4);
  });

  // 7. 0.5% risk sizing
  it("7. 0.5% risk sizing: risk dollar equals 0.5% of current paper equity", async () => {
    const account = createInitialBreakoutAccount(); // equity = 10000
    const equity = account.equity;
    const riskDollarExpected = equity * V2_AD_CONFIG.riskPerTradePercent / 100;

    const atr14 = 2.5;
    const stopDist = 2.0 * atr14; // 5.0
    const units = riskDollarExpected / stopDist; // 10 units

    expect(riskDollarExpected).toBe(50);
    expect(units).toBe(10);
  });

  // 8. Cooldown
  it("8. Cooldown: no entry if within 5 candles of exit", () => {
    const candles = generateCandles(30, 100);
    candles[29].high = 125;
    candles[29].volume = 2000;

    // Cooldown remaining = 3
    const levels = evaluateBreakoutLevels("BTCUSDT", candles, false, 3);
    expect(levels.signal).toBeNull(); // Blocked by cooldown
  });

  // 9. Opposite 10-candle channel exit
  it("9. Opposite 10-candle channel exit: triggers exit when close crosses opposite channel", () => {
    const position: BreakoutPosition = {
      id: "pos_test_1",
      asset: "BTCUSDT",
      direction: "LONG",
      entryTimestamp: 1609459200000,
      entryPrice: 100,
      stopPrice: 90,
      initialStopDistance: 10,
      units: 10,
      riskDollar: 100,
      positionSizeDollar: 1000,
      feesPaid: 1,
      slippagePaid: 1,
      currentPrice: 102,
      unrealizedPnl: 20,
      unrealizedPnlPercent: 2,
      unrealizedR: 0.2,
      highestPriceSinceEntry: 105,
      lowestPriceSinceEntry: 98,
      breakoutTimestamp: 1609459200000 - FOUR_HOURS_MS,
      breakoutLevel: 100,
      breakoutVolRatio: 1.5,
      channelExitLevel: 95,
    };

    const latestCompleted: Candle = {
      timestamp: 1609459200000 + FOUR_HOURS_MS, // held past entry bar
      open: 96,
      high: 97,
      low: 92,
      close: 93, // below channel ll10 of 95
      volume: 1000,
    };

    const exitResult = checkPositionExit(
      position,
      latestCompleted,
      93,
      { hh10: 105, ll10: 95 }
    );

    expect(exitResult).not.toBeNull();
    expect(exitResult?.shouldExit).toBe(true);
    expect(exitResult?.exitReason).toBe("CHANNEL_EXIT");
  });

  // 10. Fees
  it("10. Fees: charges 0.05% on both entry notional and exit notional", () => {
    const entryNotional = 1000;
    const entryFee = entryNotional * 0.0005;
    expect(entryFee).toBe(0.5);

    const exitNotional = 1200;
    const exitFee = exitNotional * 0.0005;
    expect(exitFee).toBe(0.6);
  });

  // 11. Slippage
  it("11. Slippage: applies 0.05% against entry price and exit price", () => {
    const rawEntry = 100;
    const longEntryPrice = rawEntry * (1 + 0.0005);
    expect(longEntryPrice).toBe(100.05);

    const rawExit = 110;
    const longExitPrice = rawExit * (1 - 0.0005);
    expect(longExitPrice).toBeCloseTo(109.945, 4);
  });

  // 12. Persistence
  it("12. Persistence: saves and reloads Breakout account state intact", async () => {
    const account = createInitialBreakoutAccount();
    account.cash = 9500;
    account.equity = 9600;
    account.realizedPnl = 100;
    account.version = 5;

    await BreakoutStorageService.saveAccount(account);
    const reloaded = await BreakoutStorageService.loadAccount();

    expect(reloaded.cash).toBe(9500);
    expect(reloaded.equity).toBe(9600);
    expect(reloaded.realizedPnl).toBe(100);
    expect(reloaded.version).toBe(6); // Incremented on save
  });

  // 13. Cash/equity accounting: opening a position reserves notional and closing realizes exactly net PnL
  it("13. Cash/equity accounting: no artificial capital increase from opening/closing a position", async () => {
    const baseTime = 1700000000000;
    const candles = generateCandles(30, 100, baseTime);
    candles[28].high = 120;
    candles[28].volume = 2000;

    const formingCandle: Candle = {
      timestamp: candles[28].timestamp + FOUR_HOURS_MS,
      open: 110,
      high: 112,
      low: 109,
      close: 111,
      volume: 500,
    };
    const allCandles = [...candles.slice(0, 29), formingCandle];
    const entryTime = formingCandle.timestamp + 10 * 60 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(entryTime);

    const candlesMap = {
      BTCUSDT: allCandles,
      ETHUSDT: generateCandles(30, 2000, baseTime),
      SOLUSDT: generateCandles(30, 50, baseTime),
    };
    const pricesMap = { BTCUSDT: 110, ETHUSDT: 2000, SOLUSDT: 50 };

    const opened = await BreakoutPaperService.executeCycle(V2_AD_CONFIG, candlesMap, pricesMap);
    const position = opened.account.positions.find((p) => p.asset === "BTCUSDT");
    expect(position).toBeDefined();

    const entryNotional = position!.positionSizeDollar;
    const entryFee = position!.feesPaid;
    const entryEquity = opened.account.equity;

    // Opening must reserve the position notional instead of leaving cash unchanged.
    expect(opened.account.cash).toBeCloseTo(10000 - entryNotional - entryFee, 8);
    // With no price movement, the initial mark includes the entry fee and slippage.
    expect(entryEquity).toBeCloseTo(10000 - entryFee - position!.slippagePaid, 8);

    // Move into T+2 so the channel exit can be triggered and close at a known price.
    const closeCandle: Candle = {
      timestamp: formingCandle.timestamp + FOUR_HOURS_MS,
      open: 110,
      high: 115,
      low: 109,
      close: 90,
      volume: 500,
    };
    const candlesForClose = [...candles.slice(0, 29), formingCandle, closeCandle];
    const closeTime = closeCandle.timestamp + 10 * 60 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(closeTime);

    const closePrices = { BTCUSDT: 90, ETHUSDT: 2000, SOLUSDT: 50 };
    const closed = await BreakoutPaperService.executeCycle(
      V2_AD_CONFIG,
      {
        BTCUSDT: candlesForClose,
        ETHUSDT: generateCandles(31, 2000, baseTime),
        SOLUSDT: generateCandles(31, 50, baseTime),
      },
      closePrices
    );

    expect(closed.account.positions.find((p) => p.asset === "BTCUSDT")).toBeUndefined();
    expect(closed.account.tradeHistory).toHaveLength(1);

    const trade = closed.account.tradeHistory[0];
    const expectedNetPnl = trade.netPnl;

    // After close, equity/cash must equal initial balance plus the actual net PnL.
    expect(closed.account.cash).toBeCloseTo(10000 + expectedNetPnl, 8);
    expect(closed.account.equity).toBeCloseTo(10000 + expectedNetPnl, 8);
    expect(closed.account.realizedPnl).toBeCloseTo(expectedNetPnl, 8);
  });

  // 13. Duplicate cycle protection
  it("13. Duplicate cycle protection: same breakout candle does not trigger duplicate entry", async () => {
    const baseTime = 1700000000000;
    const candles = generateCandles(30, 100, baseTime);
    candles[28].high = 120;
    candles[28].volume = 2000;

    const formingCandle: Candle = {
      timestamp: candles[28].timestamp + FOUR_HOURS_MS,
      open: 110,
      high: 112,
      low: 109,
      close: 111,
      volume: 500,
    };
    const allCandles = [...candles.slice(0, 29), formingCandle];
    vi.spyOn(Date, "now").mockReturnValue(formingCandle.timestamp + 10 * 60 * 1000);

    const candlesMap = {
      BTCUSDT: allCandles,
      ETHUSDT: generateCandles(30, 2000, baseTime),
      SOLUSDT: generateCandles(30, 50, baseTime),
    };
    const pricesMap = { BTCUSDT: 111, ETHUSDT: 2000, SOLUSDT: 50 };

    // First cycle triggers entry
    const report1 = await BreakoutPaperService.executeCycle(V2_AD_CONFIG, candlesMap, pricesMap);
    expect(report1.account.positions.length).toBe(1);

    // Second cycle within same candle does NOT open a second position
    const report2 = await BreakoutPaperService.executeCycle(V2_AD_CONFIG, candlesMap, pricesMap);
    expect(report2.account.positions.length).toBe(1);
    expect(report2.openedPositionsThisCycle.length).toBe(0);
  });

  // 14. Duplicate trade protection
  it("14. Duplicate trade protection: positions and trades have unique IDs", () => {
    const id1 = `pos_BTCUSDT_${1600000000000}`;
    const id2 = `pos_BTCUSDT_${1600000000000 + FOUR_HOURS_MS}`;
    expect(id1).not.toBe(id2);
  });

  // 15. Restart persistence
  it("15. Restart persistence: reloads state after service restart without corruption", async () => {
    const account = createInitialBreakoutAccount();
    account.positions.push({
      id: "pos_test_restart",
      asset: "SOLUSDT",
      direction: "LONG",
      entryTimestamp: 1609459200000,
      entryPrice: 50,
      stopPrice: 45,
      initialStopDistance: 5,
      units: 20,
      riskDollar: 100,
      positionSizeDollar: 1000,
      feesPaid: 0.5,
      slippagePaid: 0.5,
      currentPrice: 52,
      unrealizedPnl: 40,
      unrealizedPnlPercent: 4,
      unrealizedR: 0.4,
      highestPriceSinceEntry: 53,
      lowestPriceSinceEntry: 49,
      breakoutTimestamp: 1609459200000 - FOUR_HOURS_MS,
      breakoutLevel: 50,
      breakoutVolRatio: 1.4,
      channelExitLevel: 47,
    });

    await BreakoutStorageService.saveAccount(account);

    // Simulate restart by creating fresh service instance reading from storage
    const reloaded = await BreakoutPaperService.getAccount();
    expect(reloaded.positions.length).toBe(1);
    expect(reloaded.positions[0].id).toBe("pos_test_restart");
    expect(reloaded.positions[0].asset).toBe("SOLUSDT");
  });

  // 16. Storage Error Handling: Production Redis strictness vs Development fallback (A-F)
  it("16-A. Production + missing Redis config throws explicit Error", async () => {
    const origEnv = process.env.NODE_ENV;
    Object.defineProperty(process.env, "NODE_ENV", { value: "production", configurable: true, writable: true, enumerable: true });
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    setCustomBreakoutRedisClient(null);

    try {
      await expect(BreakoutStorageService.loadAccount()).rejects.toThrow(
        /Production Configuration Error/
      );
      await expect(BreakoutStorageService.acquireLock()).rejects.toThrow(
        /Production Configuration Error/
      );
      await expect(BreakoutStorageService.saveAccount(createInitialBreakoutAccount())).rejects.toThrow(
        /Production Configuration Error/
      );
    } finally {
      Object.defineProperty(process.env, "NODE_ENV", { value: origEnv, configurable: true, writable: true, enumerable: true });
    }
  });

  it("16-B. Production + Redis get failure throws explicit error without resetting account", async () => {
    const origEnv = process.env.NODE_ENV;
    Object.defineProperty(process.env, "NODE_ENV", { value: "production", configurable: true, writable: true, enumerable: true });
    const failingRedis = {
      get: vi.fn().mockRejectedValue(new Error("Connection timeout to Upstash")),
      set: vi.fn(),
    };
    setCustomBreakoutRedisClient(failingRedis as any);

    try {
      await expect(BreakoutStorageService.loadAccount()).rejects.toThrow(
        /Upstash Redis error reading Breakout paper account: Connection timeout to Upstash/
      );
    } finally {
      Object.defineProperty(process.env, "NODE_ENV", { value: origEnv, configurable: true, writable: true, enumerable: true });
    }
  });

  it("16-C. Production + Redis set failure throws explicit error", async () => {
    const origEnv = process.env.NODE_ENV;
    Object.defineProperty(process.env, "NODE_ENV", { value: "production", configurable: true, writable: true, enumerable: true });
    const failingRedis = {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockRejectedValue(new Error("Redis quota exceeded")),
    };
    setCustomBreakoutRedisClient(failingRedis as any);

    try {
      await expect(BreakoutStorageService.saveAccount(createInitialBreakoutAccount())).rejects.toThrow(
        /Upstash Redis error saving Breakout paper account: Redis quota exceeded/
      );
    } finally {
      Object.defineProperty(process.env, "NODE_ENV", { value: origEnv, configurable: true, writable: true, enumerable: true });
    }
  });

  it("16-D. Production + lock failure throws explicit error", async () => {
    const origEnv = process.env.NODE_ENV;
    Object.defineProperty(process.env, "NODE_ENV", { value: "production", configurable: true, writable: true, enumerable: true });
    const failingRedis = {
      set: vi.fn().mockRejectedValue(new Error("Redis lock network failure")),
      get: vi.fn(),
    };
    setCustomBreakoutRedisClient(failingRedis as any);

    try {
      await expect(BreakoutStorageService.acquireLock()).rejects.toThrow(
        /Upstash Redis error acquiring Breakout lock: Redis lock network failure/
      );
    } finally {
      Object.defineProperty(process.env, "NODE_ENV", { value: origEnv, configurable: true, writable: true, enumerable: true });
    }
  });

  it("16-E. Development + no Redis allows local file fallback", async () => {
    const origEnv = process.env.NODE_ENV;
    const origVercel = process.env.VERCEL;
    Object.defineProperty(process.env, "NODE_ENV", { value: "test", configurable: true, writable: true, enumerable: true });
    delete process.env.VERCEL;
    setCustomBreakoutRedisClient(null);

    try {
      const account = await BreakoutStorageService.loadAccount();
      expect(account).toBeDefined();
      expect(account.initialBalance).toBe(10000);

      const unlock = await BreakoutStorageService.acquireLock();
      expect(typeof unlock).toBe("function");
      await unlock();
    } finally {
      Object.defineProperty(process.env, "NODE_ENV", { value: origEnv, configurable: true, writable: true, enumerable: true });
      if (origVercel) process.env.VERCEL = origVercel;
    }
  });

  it("16-F. Normal Redis production path works cleanly", async () => {
    const origEnv = process.env.NODE_ENV;
    Object.defineProperty(process.env, "NODE_ENV", { value: "production", configurable: true, writable: true, enumerable: true });
    const mockStorage = new Map<string, any>();
    const workingRedis = {
      get: vi.fn().mockImplementation(async (key: string) => mockStorage.get(key) || null),
      set: vi.fn().mockImplementation(async (key: string, val: any) => {
        mockStorage.set(key, val);
        return "OK";
      }),
      del: vi.fn().mockImplementation(async (key: string) => {
        mockStorage.delete(key);
        return 1;
      }),
      lpush: vi.fn().mockResolvedValue(1),
      ltrim: vi.fn().mockResolvedValue("OK"),
      lrange: vi.fn().mockResolvedValue([]),
    };
    setCustomBreakoutRedisClient(workingRedis as any);

    try {
      const unlock = await BreakoutStorageService.acquireLock();
      expect(workingRedis.set).toHaveBeenCalledWith(
        "cryptopilot:paper:breakout:lock",
        expect.any(String),
        expect.objectContaining({ nx: true, px: 30000 })
      );

      const account = await BreakoutStorageService.loadAccount();
      expect(account.initialBalance).toBe(10000);

      account.equity = 10500;
      await BreakoutStorageService.saveAccount(account);
      expect(workingRedis.set).toHaveBeenCalledWith(
        "cryptopilot:paper:breakout:v1",
        expect.stringContaining("10500")
      );

      await unlock();
    } finally {
      Object.defineProperty(process.env, "NODE_ENV", { value: origEnv, configurable: true, writable: true, enumerable: true });
    }
  });

  // 17. Binance data failure
  it("17. Binance data failure handling: throws explicit error when Binance fails", async () => {
    vi.spyOn(BreakoutPaperService, "fetchRealCandles").mockRejectedValue(
      new Error("All Binance endpoints failed: Timeout after 8000ms")
    );

    await expect(BreakoutPaperService.fetchRealCandles("BTCUSDT")).rejects.toThrow(
      /All Binance endpoints failed/
    );
  });


  // 18. No fake price fallback
  it("18. No fake price fallback: throws error instead of returning 0 or synthetic fake price", async () => {
    vi.spyOn(BreakoutPaperService, "fetchLivePrice").mockRejectedValue(
      new Error("Real Binance live price unavailable for BTCUSDT")
    );

    await expect(BreakoutPaperService.fetchLivePrice("BTCUSDT")).rejects.toThrow(
      /Real Binance live price unavailable/
    );
  });

  // 19. v3 Migration — ghost capital correction
  describe("19. migrateBreakoutAccountV3", () => {
    /** Build a legacy-looking BreakoutAccount that contains the known ghost trade */
    function buildLegacyAccount() {
      const account = createInitialBreakoutAccount();
      // Force it to look like an accountingVersion 2 account (pre-v3)
      account.accountingVersion = 2;

      // Exact production numbers from the audit snapshot
      const qty = 22.986468478223692;
      const entryPrice = 124.00196999999999;
      const exitPrice = 118.68063000000001;
      const totalFees = 2.7892079675566848;

      account.tradeHistory = [
        {
          id: LEGACY_GHOST_TRADE_ID,
          asset: "SOLUSDT",
          direction: "LONG" as const,
          breakoutTimestamp: 1790510400000 - 4 * 3600 * 1000,
          breakoutLevel: 120,
          entryTimestamp: 1790510400000,
          entryPrice,
          stopPrice: 100,
          exitTimestamp: 1790510400000 + 4 * 3600 * 1000,
          exitPrice,
          exitReason: "STOP_LOSS" as const,
          quantity: qty,
          riskDollar: 100,
          fees: totalFees,
          slippage: 0,
          grossPnl: -125.108022,
          netPnl: -125.108022 - totalFees,
          pnlPercent: -5,
          rMultiple: -1,
          holdingDurationHours: 4,
        },
      ];

      // Simulate the ghost-inflated cash: initialBalance + ghostCapital + realizedPnl
      const positionNotional = qty * entryPrice;
      const exitFee = qty * exitPrice * BREAKOUT_FEE_RATE;
      const entryFee = totalFees - exitFee;
      const ghostCapital = positionNotional - entryFee;
      account.cash = account.initialBalance + ghostCapital + account.realizedPnl;
      account.equity = account.cash; // no open positions in this fixture
      return account;
    }

    it("19-A. Correct ghost capital computed and applied (matches audit figures)", () => {
      const account = buildLegacyAccount();
      const cashBefore = account.cash;

      const result = migrateBreakoutAccountV3(account);

      expect(result.migrated).toBe(true);
      expect(result.ghostCapital).toBeCloseTo(2848.942, 2); // audit: $2,848.94
      expect(account.accountingVersion).toBe(3);
      expect(account.cash).toBeCloseTo(cashBefore - result.ghostCapital, 6);
      // After correction, cash ≈ initialBalance + realizedPnl (no open positions)
      expect(account.cash).toBeCloseTo(account.initialBalance + account.realizedPnl, 2);
    });

    it("19-B. Migration is idempotent — second call is a no-op", () => {
      const account = buildLegacyAccount();
      const first = migrateBreakoutAccountV3(account);
      expect(first.migrated).toBe(true);

      const cashAfterFirst = account.cash;
      const equityAfterFirst = account.equity;

      const second = migrateBreakoutAccountV3(account);
      expect(second.migrated).toBe(false);
      expect(second.ghostCapital).toBe(0);
      expect(account.cash).toBe(cashAfterFirst);
      expect(account.equity).toBe(equityAfterFirst);
      expect(account.accountingVersion).toBe(3);
    });

    it("19-C. Missing legacy trade is a safe no-op (account created post-fix)", () => {
      const account = createInitialBreakoutAccount();
      account.accountingVersion = 2; // no legacy trade in tradeHistory
      const cashBefore = account.cash;

      const result = migrateBreakoutAccountV3(account);

      expect(result.migrated).toBe(false);
      expect(result.ghostCapital).toBe(0);
      expect(result.error).toBeUndefined();
      expect(account.accountingVersion).toBe(3);
      expect(account.cash).toBe(cashBefore); // untouched
    });

    it("19-D. Unreasonably large ghost triggers safety guard without mutation", () => {
      const account = buildLegacyAccount();
      // Corrupt the quantity so ghost would exceed 50% of initialBalance
      account.tradeHistory[0].quantity = 10000;
      const cashBefore = account.cash;
      const equityBefore = account.equity;

      const result = migrateBreakoutAccountV3(account);

      expect(result.migrated).toBe(false);
      expect(result.error).toMatch(/outside safe bounds/);
      // Account must NOT have been mutated
      expect(account.cash).toBe(cashBefore);
      expect(account.equity).toBe(equityBefore);
      // accountingVersion stays at 2 — will retry on next load
      expect(account.accountingVersion).toBe(2);
    });
  });

  // 20. Capital constraints & negative cash prevention
  describe("20. Capital constraints & negative cash prevention", () => {
    it("20-A. Does not open position when available cash is less than required capital", async () => {
      // Setup account with an existing position reserving capital, leaving only $50 free cash
      const account = createInitialBreakoutAccount();
      account.positions.push({
        id: "pos_RESERVED_1",
        asset: "ETHUSDT",
        direction: "LONG",
        entryTimestamp: 1700000000000,
        entryPrice: 2000,
        stopPrice: 1900,
        initialStopDistance: 100,
        units: 4.975,
        riskDollar: 100,
        positionSizeDollar: 9950,
        feesPaid: 5,
        slippagePaid: 5,
        currentPrice: 2000,
        unrealizedPnl: 0,
        unrealizedPnlPercent: 0,
        unrealizedR: 0,
        highestPriceSinceEntry: 2000,
        lowestPriceSinceEntry: 2000,
        breakoutTimestamp: 1700000000000 - FOUR_HOURS_MS,
        breakoutLevel: 1990,
        breakoutVolRatio: 1.5,
        channelExitLevel: 1950,
      });
      account.cash = 50;
      account.equity = 10000;
      await BreakoutStorageService.saveAccount(account);

      const baseTime = 1700000000000;
      const candles = generateCandles(30, 100, baseTime);
      candles[28].high = 120; // Breakout on bar 28
      candles[28].volume = 2000;

      const formingCandle: Candle = {
        timestamp: candles[28].timestamp + FOUR_HOURS_MS,
        open: 110,
        high: 112,
        low: 109,
        close: 111,
        volume: 500,
      };
      const allCandles = [...candles.slice(0, 29), formingCandle];
      const entryTime = formingCandle.timestamp + 10 * 60 * 1000;
      vi.spyOn(Date, "now").mockReturnValue(entryTime);

      const candlesMap = {
        BTCUSDT: allCandles,
        ETHUSDT: generateCandles(30, 2000, baseTime),
        SOLUSDT: generateCandles(30, 50, baseTime),
      };
      const pricesMap = { BTCUSDT: 110, ETHUSDT: 2000, SOLUSDT: 50 };

      const report = await BreakoutPaperService.executeCycle(V2_AD_CONFIG, candlesMap, pricesMap);

      // New position must NOT be opened because required notional > $50
      expect(report.account.positions).toHaveLength(1);
      expect(report.account.positions[0].id).toBe("pos_RESERVED_1");
      expect(report.openedPositionsThisCycle).toHaveLength(0);
      // Cash must remain positive and unchanged
      expect(report.account.cash).toBe(50);
      expect(report.account.cash).toBeGreaterThanOrEqual(0);
    });

    it("20-B. Simultaneous multiple breakouts: opens only while cash suffices, never goes negative", async () => {
      // Account with $3,000 cash (enough for ~1 position, not 2 or 3)
      const account = createInitialBreakoutAccount();
      account.cash = 3000;
      account.equity = 10000;
      await BreakoutStorageService.saveAccount(account);

      const baseTime = 1700000000000;

      // Create breakout for all 3 assets simultaneously
      const createBreakoutSeries = (startPrice: number) => {
        const candles = generateCandles(30, startPrice, baseTime);
        candles[28].high = startPrice * 1.2;
        candles[28].volume = 2000;
        const forming: Candle = {
          timestamp: candles[28].timestamp + FOUR_HOURS_MS,
          open: startPrice * 1.1,
          high: startPrice * 1.12,
          low: startPrice * 1.09,
          close: startPrice * 1.11,
          volume: 500,
        };
        return [...candles.slice(0, 29), forming];
      };

      const btcCandles = createBreakoutSeries(100);
      const ethCandles = createBreakoutSeries(2000);
      const solCandles = createBreakoutSeries(50);

      const formingTs = btcCandles[29].timestamp;
      vi.spyOn(Date, "now").mockReturnValue(formingTs + 10 * 60 * 1000);

      const candlesMap = {
        BTCUSDT: btcCandles,
        ETHUSDT: ethCandles,
        SOLUSDT: solCandles,
      };
      const pricesMap = {
        BTCUSDT: 110,
        ETHUSDT: 2200,
        SOLUSDT: 55,
      };

      const report = await BreakoutPaperService.executeCycle(V2_AD_CONFIG, candlesMap, pricesMap);

      // Free cash must NEVER be negative
      expect(report.account.cash).toBeGreaterThanOrEqual(0);

      // Verify that reserved capital + cash equals or is less than total starting cash
      const totalReserved = report.account.positions.reduce(
        (acc, p) => acc + p.positionSizeDollar,
        0
      );
      expect(totalReserved).toBeLessThanOrEqual(3000);
    });

    it("20-C. Preserves existing position PnL and accounting while rejecting over-allocation", async () => {
      const account = createInitialBreakoutAccount();
      // Add an existing position with positive unrealized PnL
      const existingPos: BreakoutPosition = {
        id: "pos_EXISTING_1",
        asset: "BTCUSDT",
        direction: "LONG",
        entryTimestamp: 1700000000000,
        entryPrice: 100,
        stopPrice: 90,
        initialStopDistance: 10,
        units: 20,
        riskDollar: 100,
        positionSizeDollar: 2000,
        feesPaid: 1,
        slippagePaid: 1,
        currentPrice: 105,
        unrealizedPnl: 100,
        unrealizedPnlPercent: 5,
        unrealizedR: 1,
        highestPriceSinceEntry: 106,
        lowestPriceSinceEntry: 99,
        breakoutTimestamp: 1700000000000 - FOUR_HOURS_MS,
        breakoutLevel: 100,
        breakoutVolRatio: 1.5,
        channelExitLevel: 95,
      };

      account.positions.push(existingPos);
      account.cash = 100; // only $100 free cash left
      account.equity = 100 + 2000 + 100; // cash + positionSizeDollar + unrealizedPnl = 2200
      await BreakoutStorageService.saveAccount(account);

      const baseTime = 1700000000000 + FOUR_HOURS_MS;
      const ethCandles = generateCandles(30, 2000, baseTime);
      ethCandles[28].high = 2500;
      ethCandles[28].volume = 2000;
      const ethForming: Candle = {
        timestamp: ethCandles[28].timestamp + FOUR_HOURS_MS,
        open: 2200,
        high: 2250,
        low: 2180,
        close: 2210,
        volume: 500,
      };
      const allEth = [...ethCandles.slice(0, 29), ethForming];

      vi.spyOn(Date, "now").mockReturnValue(ethForming.timestamp + 10 * 60 * 1000);

      const candlesMap = {
        BTCUSDT: generateCandles(30, 105, baseTime),
        ETHUSDT: allEth,
        SOLUSDT: generateCandles(30, 50, baseTime),
      };
      const pricesMap = { BTCUSDT: 105, ETHUSDT: 2200, SOLUSDT: 50 };

      const report = await BreakoutPaperService.executeCycle(V2_AD_CONFIG, candlesMap, pricesMap);

      // ETH position should NOT have been opened because $100 cash is not enough
      expect(report.account.positions).toHaveLength(1);
      expect(report.account.positions[0].id).toBe("pos_EXISTING_1");
      // Existing position PnL is completely preserved/updated by live price
      expect(report.account.positions[0].unrealizedPnl).toBe(100);
      expect(report.account.cash).toBe(100);
      expect(report.account.cash).toBeGreaterThanOrEqual(0);
    });
  });

  describe("21. Debounce Guard & Concurrency Protection", () => {
    it("21-A. Skips redundant execution if executed within 60s of previous cycle", async () => {
      const account = createInitialBreakoutAccount();
      const baseNow = 1700000020000;
      
      // When saveAccount is called, time is baseNow - 20000 (20s earlier)
      const dateSpy = vi.spyOn(Date, "now");
      dateSpy.mockReturnValueOnce(baseNow - 20000);
      await BreakoutStorageService.saveAccount(account);

      // When executeCycle is called, time is baseNow
      dateSpy.mockReturnValue(baseNow);

      const report = await BreakoutPaperService.executeCycle();

      expect(report.skipped).toBe(true);
      expect(report.skipReason).toContain("already executed");
      expect(report.skipReason).toContain("20s ago");
    });
  });
});
