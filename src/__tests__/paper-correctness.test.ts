import { describe, expect, it } from "vitest";
import { PaperTradingWallet } from "../core/paper/wallet";
import { computeModelDTelemetry } from "../core/paper/model-d-tracker";
import {
  acquireRedisLease,
  commitWithLease,
  LockLostError,
} from "../core/storage/redis-lock";
import { Candle, TradingSignal } from "../core/types";

const baseSignal = (overrides: Partial<TradingSignal>): TradingSignal => ({
  id: `sig_${Math.random().toString(36).slice(2)}`,
  asset: "BTCUSDT",
  timestamp: Date.now(),
  stance: "BUY",
  type: "LONG",
  currentPrice: 1000,
  entryRange: { min: 999, max: 1001, ideal: 1000 },
  stopLoss: 990,
  stopLossPercentage: 1,
  takeProfitTargets: [
    { level: 1, price: 1030, percentage: 3, rewardRisk: 3, description: "TP1" },
    { level: 2, price: 1060, percentage: 6, rewardRisk: 6, description: "TP2" },
  ],
  riskRewardRatio: 3,
  confidenceScore: 80,
  recommendedRiskPercent: 1,
  invalidationConditions: [],
  technicalSummary: {} as any,
  marketStructure: {} as any,
  marketContext: {} as any,
  ...overrides,
});

function makeFakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    set: async (key: string, value: string, options?: { nx?: boolean }) => {
      if (options?.nx && store.has(key)) return null;
      store.set(key, value);
      return "OK";
    },
    get: async (key: string) => store.get(key) ?? null,
    del: async (key: string) => (store.delete(key) ? 1 : 0),
  };
}

describe("Paper trading financial correctness", () => {
  it("applies entry and exit fees exactly once across the balance ledger", () => {
    const wallet = new PaperTradingWallet(10000);
    const signal = baseSignal({ asset: "BTCUSDT", currentPrice: 1000, stopLoss: 950 });
    const position = wallet.openPositionFromSignal(signal, 1.0, "MARKET");

    const afterOpen = wallet.getAccount();
    expect(afterOpen.balance).toBe(Number((10000 - (position.openFee ?? 0)).toFixed(2)));

    const closed = wallet.updateMarketPrices("BTCUSDT", 1100);
    expect(closed).toHaveLength(1);

    const account = wallet.getAccount();
    const trade = account.tradeHistory[0];
    const expectedNet = Number(
      ((1100 - position.entryPrice) * position.sizeUnits - (position.openFee ?? 0) - (trade.exitFee ?? 0)).toFixed(2)
    );

    expect(trade.realizedPnl).toBe(expectedNet);
    expect(account.balance).toBe(Number((10000 + expectedNet).toFixed(2)));
    expect(account.realizedPnl).toBe(expectedNet);
  });

  it("reserves margin across multiple open positions and rejects over-allocation", () => {
    const wallet = new PaperTradingWallet(10000);

    wallet.openPositionFromSignal(
      baseSignal({ asset: "BTCUSDT", currentPrice: 1000, stopLoss: 995, id: "sig_btc" }),
      1.0,
      "MARKET"
    );

    expect(() =>
      wallet.openPositionFromSignal(
        baseSignal({ asset: "ETHUSDT", currentPrice: 1000, stopLoss: 995, id: "sig_eth" }),
        1.0,
        "MARKET"
      )
    ).toThrow(/Insufficient free virtual margin/i);

    expect(wallet.getAccount().positions).toHaveLength(1);
  });

  it("never lets the same asset hold two open positions", () => {
    const wallet = new PaperTradingWallet(10000);
    wallet.openPositionFromSignal(baseSignal({ asset: "BTC/USDT", id: "sig_a" }), 1.0, "MARKET");

    expect(() =>
      wallet.openPositionFromSignal(baseSignal({ asset: "BTCUSDT", id: "sig_b" }), 1.0, "MARKET")
    ).toThrow(/already open/i);
  });
});

describe("Model D candle timing", () => {
  const interval = 4 * 60 * 60 * 1000;
  const closed: Candle[] = Array.from({ length: 60 }, (_, index) => {
    const close = 80000 + index * 50;
    return {
      timestamp: 1_700_000_000_000 + index * interval,
      open: close - 20,
      high: close + 100,
      low: close - 80,
      close,
      volume: 1000,
    };
  });

  it("ignores the still-forming candle for EMA, ATR and swing trailing levels", () => {
    const calmForming: Candle = {
      timestamp: 1_700_000_000_000 + 60 * interval,
      open: 83000,
      high: 83100,
      low: 82900,
      close: 83000,
      volume: 500,
    };
    const wildForming: Candle = {
      ...calmForming,
      low: 1,
      high: 999999,
      close: 999999,
    };

    const calm = computeModelDTelemetry("BTCUSDT", [...closed, calmForming]);
    const wild = computeModelDTelemetry("BTCUSDT", [...closed, wildForming]);

    expect(wild.ema20).toBe(calm.ema20);
    expect(wild.ema50).toBe(calm.ema50);
    expect(wild.ema200).toBe(calm.ema200);
    expect(wild.atr14).toBe(calm.atr14);
    expect(wild.swingTrailingLevelLong).toBe(calm.swingTrailingLevelLong);
    expect(wild.lastClosedClose).toBe(calm.lastClosedClose);
    expect(wild.currentPrice).toBe(999999);
  });
});

describe("Redis lease ownership", () => {
  it("does not release a lease owned by another worker", async () => {
    const redis = makeFakeRedis();
    const lease = await acquireRedisLease(redis as any, "test:lock", {
      ttlMs: 1000,
      autoRenew: false,
      acquireTimeoutMs: 100,
    });

    expect(redis.store.get("test:lock")).toBe(lease.token);

    redis.store.set("test:lock", "another_worker_token");
    await lease.release();

    expect(redis.store.get("test:lock")).toBe("another_worker_token");
  });

  it("refuses to commit state after the lease was lost", async () => {
    const redis = makeFakeRedis();
    const lease = await acquireRedisLease(redis as any, "test:lock", {
      ttlMs: 1000,
      autoRenew: false,
      acquireTimeoutMs: 100,
    });

    await commitWithLease(redis as any, lease, "test:state", '{"version":1}');
    expect(redis.store.get("test:state")).toBe('{"version":1}');

    redis.store.set("test:lock", "another_worker_token");

    await expect(
      commitWithLease(redis as any, lease, "test:state", '{"version":2}')
    ).rejects.toBeInstanceOf(LockLostError);
    expect(redis.store.get("test:state")).toBe('{"version":1}');
  });
});
