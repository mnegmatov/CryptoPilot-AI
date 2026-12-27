import type { Redis } from "@upstash/redis";
import { describe, expect, it, vi } from "vitest";
import { mirrorLongTradesToTestnet } from "../core/execution/mirror";
import type { ExecutionBroker } from "../core/execution/types";
import { formatBotCycleAlert, sendTelegramAlert } from "../core/observability/telegram";
import { runFastMultiBotReplay } from "../core/paper/fast-replay";
import { PaperTradingService } from "../core/paper/service";
import { PAPER_LOCK_KEY, setCustomRedisClient } from "../core/paper/storage";
import type { Candle, MarketContextData } from "../core/types";

const STEP_4H = 14_400_000;
const BASE_TS = Math.floor(1_700_000_000_000 / STEP_4H) * STEP_4H;

function makeCandles(count: number, basePrice: number, drift = 0.25): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const p = basePrice + i * drift + Math.sin(i / 6) * (basePrice * 0.01);
    return {
      timestamp: BASE_TS + i * STEP_4H,
      open: p - basePrice * 0.002,
      high: p + basePrice * 0.008,
      low: p - basePrice * 0.008,
      close: p + basePrice * 0.002,
      volume: 1000 + (i % 9) * 120,
    };
  });
}

describe("Batch Model D locking, Telegram alerts, Testnet mirror, and Fast Replay", () => {
  it("executes multiple symbols in executeModelDAutoCycleBatch under a single Redis lock", async () => {
    const store = new Map<string, string>();
    let lockAcquires = 0;

    const mockRedis = {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string, opts?: { nx?: boolean }) => {
        if (k === PAPER_LOCK_KEY && opts?.nx) {
          lockAcquires += 1;
        }
        if (opts?.nx && store.has(k)) return null;
        store.set(k, v);
        return "OK";
      },
      del: async (k: string) => (store.delete(k) ? 1 : 0),
      eval: async (script: string, keys: string[], args: string[]) => {
        const key = keys[0];
        if (!key) return 0;
        if (script.includes("del")) {
          if (store.get(key) === args[0]) {
            store.delete(key);
            return 1;
          }
          return 0;
        }
        if (script.includes("set")) {
          if (store.get(key) === args[0]) {
            store.set(keys[1], args[1]);
            return 1;
          }
          return 0;
        }
        return 1;
      },
    } as unknown as Redis;

    const ctx: MarketContextData = {
      fearGreedIndex: 55,
      fearGreedSentiment: "Greed",
      fundingRate: 0.0001,
      marketRegime: "TRENDING_BULL",
    };

    setCustomRedisClient(mockRedis);
    try {
      const { reports } = await PaperTradingService.executeModelDAutoCycleBatch(
        [
          { symbol: "BTCUSDT", candles4h: makeCandles(80, 50_000, 120), context: ctx },
          { symbol: "ETHUSDT", candles4h: makeCandles(80, 2_500, 6), context: ctx },
          { symbol: "SOLUSDT", candles4h: makeCandles(80, 100, 0.3), context: ctx },
        ],
        true
      );

      expect(lockAcquires).toBe(1);
      expect(Object.keys(reports).sort()).toEqual(["BTCUSDT", "ETHUSDT", "SOLUSDT"]);
    } finally {
      setCustomRedisClient(undefined);
    }
  });

  it("handles Telegram alerts safely across unconfigured, success, HTTP 500, and empty payloads", async () => {
    expect(formatBotCycleAlert({})).toBeNull();
    expect(formatBotCycleAlert({ opened: ["BTC LONG"] })).toContain("CryptoPilot AI · События цикла");

    const skipped = await sendTelegramAlert("hello", { env: { NODE_ENV: "test" } });
    expect(skipped).toEqual({ sent: false, skipped: true });

    const okFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const sent = await sendTelegramAlert("Test alert", {
      env: { NODE_ENV: "test", TELEGRAM_BOT_TOKEN: "tok", TELEGRAM_CHAT_ID: "123" },
      fetchImpl: okFetch as unknown as typeof fetch,
    });
    expect(sent).toEqual({ sent: true });
    expect(okFetch).toHaveBeenCalledTimes(1);

    const errFetch = vi.fn(async () => new Response("server down", { status: 500 }));
    const failed = await sendTelegramAlert("Test alert", {
      env: { NODE_ENV: "test", TELEGRAM_BOT_TOKEN: "tok", TELEGRAM_CHAT_ID: "123" },
      fetchImpl: errFetch as unknown as typeof fetch,
    });
    expect(failed.sent).toBe(false);
    expect(failed.error).toContain("500");
  });

  it("mirrors LONG trades only to Testnet broker and isolates failures", async () => {
    const inactive = await mirrorLongTradesToTestnet({
      botId: "modeld",
      env: { NODE_ENV: "test", EXECUTION_MODE: "paper" },
      opened: [
        { symbol: "BTCUSDT", direction: "LONG", quantity: 0.01, entryPrice: 50_000, stopPrice: 48_000, candleTimestamp: BASE_TS },
      ],
    });
    expect(inactive.active).toBe(false);
    expect(inactive.executed).toBe(0);

    const broker: ExecutionBroker = {
      mode: "binance_testnet",
      placeMarketOrder: vi.fn(async (intent) => {
        if (intent.symbol === "FAILUSDT") throw new Error("Simulated exchange error");
        return {
          mode: "binance_testnet" as const,
          orderId: "1",
          clientOrderId: intent.clientOrderId,
          symbol: intent.symbol,
          side: intent.side,
          status: "FILLED" as const,
          executedQty: intent.quantity,
          avgPrice: intent.referencePrice,
          timestamp: Date.now(),
        };
      }),
      placeProtectiveStop: vi.fn(async (intent) => ({
        mode: "binance_testnet" as const,
        orderId: "2",
        clientOrderId: intent.clientOrderId,
        symbol: intent.symbol,
        side: intent.side,
        status: "NEW" as const,
        executedQty: 0,
        avgPrice: intent.stopPrice,
        timestamp: Date.now(),
      })),
      fetchBalances: vi.fn(async () => []),
      fetchOpenPositions: vi.fn(async () => []),
    };

    const report = await mirrorLongTradesToTestnet({
      botId: "aipilot",
      broker,
      opened: [
        { symbol: "BTCUSDT", direction: "LONG", quantity: 0.01, entryPrice: 50_000, stopPrice: 48_500, candleTimestamp: BASE_TS },
        { symbol: "ETHUSDT", direction: "SHORT", quantity: 0.5, entryPrice: 2_500, stopPrice: 2_600, candleTimestamp: BASE_TS },
        { symbol: "FAILUSDT", direction: "LONG", quantity: 1, entryPrice: 100, stopPrice: 90, candleTimestamp: BASE_TS },
      ],
      closed: [
        { symbol: "BTCUSDT", direction: "LONG", quantity: 0.01, exitPrice: 51_000, candleTimestamp: BASE_TS + STEP_4H },
        { symbol: "SOLUSDT", direction: "SHORT", quantity: 2, exitPrice: 100, candleTimestamp: BASE_TS + STEP_4H },
      ],
    });

    expect(report.active).toBe(true);
    expect(report.executed).toBe(3); // BUY + STOP_LOSS_LIMIT + SELL
    expect(report.skippedShorts).toBe(2);
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toContain("FAILUSDT");
  });

  it("runs fast offline multi-bot replay across all 8 rows on synthetic 240-bar feeds", async () => {
    const feeds = {
      BTCUSDT: makeCandles(240, 50_000, 120),
      ETHUSDT: makeCandles(240, 2_500, 6),
      SOLUSDT: makeCandles(240, 100, 0.3),
    };

    const summaries = await runFastMultiBotReplay(feeds, { warmupBars: 210, maxBars: 30 });
    expect(summaries).toHaveLength(8);
    expect(summaries.map((s) => s.botId)).toEqual([
      "model-d-long",
      "cross20-long",
      "breakout-long",
      "cross20-short",
      "model-d-short",
      "breakout-short",
      "ai-pilot-ml-filter",
      "ai-pilot-ml-shadow",
    ]);
    for (const s of summaries) {
      expect(Number.isFinite(s.finalEquity)).toBe(true);
      expect(s.finalEquity).toBeGreaterThan(0);
      expect(Number.isFinite(s.maxDrawdownPct)).toBe(true);
      expect(s.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    }
  });
});
