import { beforeEach, describe, expect, it, vi } from "vitest";

const nowRef = { value: 1_798_300_000_000 };
let mockAiPilot: any;
let mockModelD: any;

vi.mock("../core/paper/service", () => ({
  PaperTradingService: {
    getAccount: async () => mockModelD,
  },
}));

vi.mock("../core/breakout-paper/service", () => ({
  BreakoutPaperService: {
    getAccount: async () => ({
      initialBalance: 10000,
      equity: 9950,
      realizedPnl: -50,
      unrealizedPnl: 0,
      positions: [],
      tradeHistory: [{ id: "b1", netPnl: -50, entryTimestamp: 1_700_100_000_000, exitTimestamp: 1_700_110_000_000 }],
      stats: { maxDrawdown: 1.2 },
      archive: [],
      lastUpdated: nowRef.value,
    }),
    getSnapshots: async () => [],
  },
}));

vi.mock("../core/paper/shadow", () => ({
  readShadow: async () => null,
}));

vi.mock("../core/paper/shorts", () => ({
  readShorts: async () => null,
}));

vi.mock("../core/ai-pilot/storage", () => ({
  getAiPilotAccount: async () => mockAiPilot,
}));

vi.mock("../core/data/binance", () => ({
  fetchBinanceBatchTickers: async () => [
    { symbol: "BTCUSDT", lastPrice: 90000, priceChangePercent: 1.25 },
  ],
}));

vi.mock("../core/paper/equity-history", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../core/paper/equity-history")>();
  return {
    ...actual,
    readAllBotsEquityHistory: async () => ({}),
  };
});

import { GET } from "../app/api/comparison/route";

describe("GET /api/comparison (all 7 bots)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(nowRef.value);
    mockModelD = {
      initialBalance: 10000,
      equity: 10050,
      realizedPnl: 50,
      unrealizedPnl: 0,
      positions: [],
      tradeHistory: [{ id: "m1", realizedPnl: 50, openedAt: nowRef.value - 2 * 3_600_000, closedAt: nowRef.value - 3_600_000 }],
      archive: [{ recordedAt: 1, source: "reset", positions: [], tradeHistory: [{ id: "old1" }] }],
      lastUpdated: nowRef.value,
    };
    mockAiPilot = {
      initialBalance: 10000,
      equity: 10000,
      realizedPnl: 0,
      unrealizedPnl: 0,
      maxDrawdownPct: 0,
      positions: [],
      tradeHistory: [],
      archive: [],
      startedAt: 1_700_500_000_000,
      lastUpdated: nowRef.value,
      status: "WAITING",
      challengerSummary: { championExperimental: true },
    };
  });

  it("returns all 7 bots, flags missing data and different start dates, never sums accounts", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.bots).toHaveLength(7);

    const names = body.bots.map((b: any) => b.name);
    expect(names).toEqual([
      "Vector LONG",
      "Cruise LONG",
      "Afterburner LONG",
      "Vector SHORT",
      "Cruise SHORT",
      "Afterburner SHORT",
      "Autopilot",
    ]);

    const cross = body.bots.find((b: any) => b.id === "cross20-long");
    expect(cross.equity).toBeNull();
    expect(cross.status).toBe("Недостаточно данных");

    const ai = body.bots.find((b: any) => b.id === "ai-pilot");
    expect(ai.experimental).toBe(true);

    expect(body.differentStartDatesWarning).toBe(true);
    expect(body.independentAccountsNotice).toContain("нельзя суммировать");
    vi.useRealTimers();
  });

  it("computes accurate time-window periods separating 24h from older closed trades", async () => {
    mockModelD = {
      ...mockModelD,
      equity: 10120,
      realizedPnl: 120,
      tradeHistory: [
        { id: "recent", realizedPnl: 20, openedAt: nowRef.value - 5 * 3_600_000, closedAt: nowRef.value - 2 * 3_600_000 },
        { id: "old_10d", realizedPnl: 100, openedAt: nowRef.value - 11 * 86_400_000, closedAt: nowRef.value - 10 * 86_400_000 },
      ],
    };

    const res = await GET();
    const body = await res.json();
    const md = body.bots.find((b: any) => b.id === "model-d-long");

    expect(md.periods["24h"].closedTrades).toBe(1);
    expect(md.periods["24h"].netProfit).toBe(20);
    expect(md.periods["24h"].returnPct).toBe(0.2);
    expect(md.periods["7d"].closedTrades).toBe(1);
    expect(md.periods["30d"].closedTrades).toBe(2);
    expect(md.periods["30d"].netProfit).toBe(120);
    expect(md.periods.all.closedTrades).toBe(2);
    expect(md.periods.all.returnPct).toBe(1.2);
    vi.useRealTimers();
  });

  it("marks AI Pilot as OFFLINE and not fresh when lastSuccessfulCycleAt is stale (>25m)", async () => {
    mockAiPilot = {
      ...mockAiPilot,
      status: "ONLINE",
      cycleCount: 12,
      lastUpdated: nowRef.value, // even if lastUpdated was touched recently
      lastSuccessfulCycleAt: nowRef.value - 30 * 60_000,
    };

    const res = await GET();
    const body = await res.json();
    const ai = body.bots.find((b: any) => b.id === "ai-pilot");

    expect(ai.status).toBe("OFFLINE");
    expect(ai.fresh).toBe(false);
    vi.useRealTimers();
  });

  it("attaches chronologically sorted equityCurve for bots including start and current equity", async () => {
    const res = await GET();
    const body = await res.json();
    const md = body.bots.find((b: any) => b.id === "model-d-long");
    const br = body.bots.find((b: any) => b.id === "breakout-long");

    expect(Array.isArray(md.equityCurve)).toBe(true);
    expect(md.equityCurve.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < md.equityCurve.length; i++) {
      expect(md.equityCurve[i].t).toBeGreaterThanOrEqual(md.equityCurve[i - 1].t);
    }
    expect(md.equityCurve[md.equityCurve.length - 1].eq).toBe(10050);
    expect(br.equityCurve[br.equityCurve.length - 1].eq).toBe(9950);
    vi.useRealTimers();
  });

  it("computes non-zero maxDrawdownPct from equityCurve when account omits maxDrawdownPct", async () => {
    mockModelD = {
      initialBalance: 10000,
      equity: 9816.94,
      realizedPnl: -157.37,
      unrealizedPnl: -25.69,
      positions: [],
      tradeHistory: [
        { id: "m_win", realizedPnl: 100, openedAt: nowRef.value - 5 * 86_400_000, closedAt: nowRef.value - 4 * 86_400_000 },
        { id: "m_loss", realizedPnl: -257.37, openedAt: nowRef.value - 3 * 86_400_000, closedAt: nowRef.value - 2 * 86_400_000 },
      ],
      archive: [],
      lastUpdated: nowRef.value,
    };

    const res = await GET();
    const body = await res.json();
    const md = body.bots.find((b: any) => b.id === "model-d-long");

    // Peak 10100 -> trough 9816.94 => ~2.80% drawdown
    expect(md.maxDrawdownPct).toBeGreaterThan(2.7);
    expect(md.maxDrawdownPct).toBeLessThan(2.9);
    vi.useRealTimers();
  });

  it("uses the account's high-water mark even when the peak is absent from the chart", async () => {
    mockModelD = {
      initialBalance: 10_000,
      equity: 10_030.85,
      peakEquity: 10_102.32,
      positions: [],
      tradeHistory: [],
      archive: [],
      lastUpdated: nowRef.value,
    };
    const res = await GET();
    const body = await res.json();
    const bot = body.bots.find((b: { id: string }) => b.id === "model-d-long");
    expect(bot.maxDrawdownPct).toBe(0.71);
  });

});
