import { describe, expect, it, vi } from "vitest";

vi.mock("../core/paper/service", () => ({
  PaperTradingService: {
    getAccount: async () => ({
      initialBalance: 10000,
      equity: 10050,
      realizedPnl: 50,
      unrealizedPnl: 0,
      positions: [],
      tradeHistory: [{ id: "m1", realizedPnl: 50, openedAt: 1_700_000_000_000, closedAt: 1_700_010_000_000 }],
      archive: [{ recordedAt: 1, source: "reset", positions: [], tradeHistory: [{ id: "old1" }] }],
      lastUpdated: Date.now(),
    }),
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
      lastUpdated: Date.now(),
    }),
  },
}));

vi.mock("../core/paper/shadow", () => ({
  readShadow: async () => null,
}));

vi.mock("../core/paper/shorts", () => ({
  readShorts: async () => null,
}));

vi.mock("../core/ai-pilot/storage", () => ({
  getAiPilotAccount: async () => ({
    initialBalance: 10000,
    equity: 10000,
    realizedPnl: 0,
    unrealizedPnl: 0,
    maxDrawdownPct: 0,
    positions: [],
    tradeHistory: [],
    archive: [],
    startedAt: 1_700_500_000_000,
    lastUpdated: Date.now(),
    status: "WAITING",
    challengerSummary: { championExperimental: true },
  }),
}));

vi.mock("../core/data/binance", () => ({
  fetchBinanceBatchTickers: async () => [
    { symbol: "BTCUSDT", lastPrice: 90000, priceChangePercent: 1.25 },
  ],
}));

import { GET } from "../app/api/comparison/route";

describe("GET /api/comparison (all 7 bots)", () => {
  it("returns all 7 bots, flags missing data and different start dates, never sums accounts", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.bots).toHaveLength(7);

    const names = body.bots.map((b: any) => b.name);
    expect(names).toEqual([
      "Cross20 LONG",
      "Model D LONG",
      "Breakout LONG",
      "Cross20 SHORT",
      "Model D SHORT",
      "Breakout SHORT",
      "AI Pilot",
    ]);

    const cross = body.bots.find((b: any) => b.id === "cross20-long");
    expect(cross.equity).toBeNull();
    expect(cross.status).toBe("Недостаточно данных");

    const ai = body.bots.find((b: any) => b.id === "ai-pilot");
    expect(ai.experimental).toBe(true);

    expect(body.differentStartDatesWarning).toBe(true);
    expect(body.independentAccountsNotice).toContain("нельзя суммировать");
  });
});
