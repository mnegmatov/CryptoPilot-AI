import { describe, expect, it } from "vitest";
import { computePairwiseReturnCorrelation, evaluatePortfolioCorrelation } from "../core/ai-pilot/correlation";
import { evaluateNewEntryRisk } from "../core/ai-pilot/risk-manager";
import { createInitialAiPilotAccount } from "../core/ai-pilot/storage";
import type { Candle } from "../core/types";

function makeSeries(count: number, fn: (i: number) => number): Candle[] {
  const start = 1_700_000_000_000;
  const step = 4 * 3_600_000;
  let price = 100;
  return Array.from({ length: count }, (_, i) => {
    price = Math.max(10, price * (1 + fn(i)));
    return {
      timestamp: start + i * step,
      open: price * 0.999,
      high: price * 1.005,
      low: price * 0.995,
      close: price,
      volume: 1000,
    };
  });
}

describe("Portfolio Pairwise Correlation Matrix & Altcoin Beta Guard", () => {
  it("computes +1 correlation for co-moving assets, -1 for inverse, and null on insufficient overlap", () => {
    const a = makeSeries(70, (i) => Math.sin(i * 0.7) * 0.02);
    const same = makeSeries(70, (i) => Math.sin(i * 0.7) * 0.02);
    const inv = makeSeries(70, (i) => -Math.sin(i * 0.7) * 0.02);

    expect(computePairwiseReturnCorrelation(a, same, 60)).toBeGreaterThan(0.99);
    expect(computePairwiseReturnCorrelation(a, inv, 60)).toBeLessThan(-0.99);
    expect(computePairwiseReturnCorrelation(a.slice(0, 10), same.slice(0, 10), 60)).toBeNull();
  });

  it("hard-blocks duplicate same-direction bets >= 0.90 and scales risk 0.65x for >= 0.75", () => {
    const now = Date.parse("2026-12-26T20:00:00Z");
    const acc = createInitialAiPilotAccount(now);
    acc.positions.push({
      id: "pos_eth",
      asset: "ETHUSDT",
      direction: "LONG",
      strategy: "ModelD",
      entryTimestamp: now - 3_600_000,
      entryBarTimestamp: now - 3_600_000,
      entryPrice: 3000,
      currentPrice: 3000,
      stopPrice: 2900,
      initialStopPrice: 2900,
      trailingStopPrice: null,
      exitMode: "swing5",
      atrMult: 2.5,
      qty: 0.1,
      notional: 300,
      riskDollar: 10,
      riskPercent: 0.1,
      openFee: 0.15,
      slippagePaid: 0.15,
      fundingAccrued: 0,
      lastFundingTimestamp: now,
      unrealizedPnl: 0,
      unrealizedPnlPercent: 0,
      highestSinceEntry: 3000,
      lowestSinceEntry: 3000,
      regimeAtEntry: "BULL",
      modelVersion: "v1",
      aiScore: 0.5,
      aiCalibrated: true,
      entryReason: "test",
    });

    const base = {
      account: acc,
      asset: "SOLUSDT",
      direction: "LONG" as const,
      entryPrice: 100,
      stopDist: 5,
      regime: "BULL" as const,
      btcCorrelation: 0.4,
      candleTimestamp: now - 4 * 3_600_000,
      now,
      quoteTimestamp: now,
      isHighVolBar: false,
    };

    const blocked = evaluateNewEntryRisk({
      ...base,
      maxOpenPairwiseCorr: 0.94,
      mostCorrelatedOpenAsset: "ETHUSDT",
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reasonRu).toContain("ETHUSDT");
    expect(blocked.reasonRu).toContain("0.94");

    const scaled = evaluateNewEntryRisk({
      ...base,
      maxOpenPairwiseCorr: 0.82,
      mostCorrelatedOpenAsset: "ETHUSDT",
    });
    expect(scaled.allowed).toBe(true);
    expect(scaled.effectiveRiskScale).toBe(0.65);
    expect(scaled.reasonRu).toContain("ETHUSDT");

    const barsA = makeSeries(70, (i) => Math.sin(i * 0.7) * 0.02);
    const barsB = makeSeries(70, (i) => Math.sin(i * 0.7) * 0.02);
    const summary = evaluatePortfolioCorrelation("SOLUSDT", "LONG", acc.positions, {
      SOLUSDT: barsA,
      ETHUSDT: barsB,
    });
    expect(summary.mostCorrelatedAsset).toBe("ETHUSDT");
    expect(summary.maxSameDirCorr).toBeGreaterThan(0.99);
  });
});
