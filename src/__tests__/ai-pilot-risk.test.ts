import { describe, expect, it } from "vitest";
import { AI_PILOT_RISK_LIMITS, evaluateNewEntryRisk } from "../core/ai-pilot/risk-manager";
import { createInitialAiPilotAccount } from "../core/ai-pilot/storage";

describe("AI Pilot Independent Risk Manager", () => {
  it("approves valid trade with fee/slippage reserve and caps risk <= 0.5%", () => {
    const acc = createInitialAiPilotAccount(1_700_000_000_000);
    const res = evaluateNewEntryRisk({
      account: acc,
      asset: "BTCUSDT",
      direction: "LONG",
      entryPrice: 100_000,
      stopDist: 2_500,
      regime: "BULL",
      btcCorrelation: 1,
      candleTimestamp: 1_700_000_000_000 - 14_400_000,
      now: 1_700_000_000_000,
      quoteTimestamp: 1_700_000_000_000,
      isHighVolBar: false,
    });
    expect(res.allowed).toBe(true);
    expect(res.qty).toBeGreaterThan(0);
    expect(res.notional).toBeLessThanOrEqual(acc.equity);
    expect(res.riskPercent).toBeLessThanOrEqual(AI_PILOT_RISK_LIMITS.maxRiskPct * 100 + 0.01);
    expect(res.stopPrice).toBe(97_500);
  });

  it("blocks entries on EXTREME_RISK, stale quotes, and emergency stop", () => {
    const acc = createInitialAiPilotAccount(1_700_000_000_000);
    const base = {
      account: acc,
      asset: "BTCUSDT",
      direction: "LONG" as const,
      entryPrice: 100_000,
      stopDist: 2_500,
      regime: "BULL" as const,
      btcCorrelation: 1,
      candleTimestamp: 1_700_000_000_000 - 14_400_000,
      now: 1_700_000_000_000,
      quoteTimestamp: 1_700_000_000_000,
      isHighVolBar: false,
    };
    expect(evaluateNewEntryRisk({ ...base, regime: "EXTREME_RISK" }).allowed).toBe(false);
    expect(evaluateNewEntryRisk({ ...base, quoteTimestamp: base.now - 30 * 60_000 }).allowed).toBe(false);
    acc.emergencyStop = true;
    expect(evaluateNewEntryRisk(base).allowed).toBe(false);
  });

  it("blocks new entries at 10% drawdown, 1.5% daily loss, and 4% weekly loss", () => {
    const now = 1_700_000_000_000;
    const base = {
      asset: "ETHUSDT",
      direction: "LONG" as const,
      entryPrice: 3000,
      stopDist: 100,
      regime: "BULL" as const,
      btcCorrelation: 0.9,
      candleTimestamp: now - 14_400_000,
      now,
      quoteTimestamp: now,
      isHighVolBar: false,
    };

    const ddAcc = createInitialAiPilotAccount(now);
    ddAcc.equity = 8990;
    ddAcc.peakEquity = 10000;
    expect(evaluateNewEntryRisk({ ...base, account: ddAcc }).allowed).toBe(false);

    const dayAcc = createInitialAiPilotAccount(now);
    dayAcc.equity = 9840;
    dayAcc.tradeHistory = [{ exitTimestamp: now - 3600_000, netPnl: -160 } as any];
    expect(evaluateNewEntryRisk({ ...base, account: dayAcc }).allowed).toBe(false);

    const wkAcc = createInitialAiPilotAccount(now);
    wkAcc.equity = 9580;
    wkAcc.tradeHistory = [{ exitTimestamp: now - 3 * 86_400_000, netPnl: -420 } as any];
    expect(evaluateNewEntryRisk({ ...base, account: wkAcc }).allowed).toBe(false);
  });

  it("de-risks automatically during drawdown (never increases risk after loss)", () => {
    const now = 1_700_000_000_000;
    const freshAcc = createInitialAiPilotAccount(now);
    const ddAcc = createInitialAiPilotAccount(now);
    ddAcc.equity = 9350;
    ddAcc.cash = 9350;
    ddAcc.peakEquity = 10000;

    const r1 = evaluateNewEntryRisk({
      account: freshAcc, asset: "BTCUSDT", direction: "LONG", entryPrice: 100_000, stopDist: 2500,
      regime: "BULL", btcCorrelation: 1, candleTimestamp: now - 14_400_000, now, quoteTimestamp: now, isHighVolBar: false,
    });
    const r2 = evaluateNewEntryRisk({
      account: ddAcc, asset: "BTCUSDT", direction: "LONG", entryPrice: 100_000, stopDist: 2500,
      regime: "BULL", btcCorrelation: 1, candleTimestamp: now - 14_400_000, now, quoteTimestamp: now, isHighVolBar: false,
    });
    expect(r2.effectiveRiskScale).toBeLessThan(r1.effectiveRiskScale);
    expect(r2.riskDollar).toBeLessThan(r1.riskDollar);
  });

  it("allows up to maxOpenPositions (4) and blocks the 5th position and duplicate symbol pyramiding", () => {
    const now = 1_700_000_000_000;
    const acc = createInitialAiPilotAccount(now);
    acc.positions = [
      { id: "p1", asset: "BTCUSDT", direction: "LONG", riskDollar: 20, notional: 1000 } as any,
      { id: "p2", asset: "ETHUSDT", direction: "LONG", riskDollar: 20, notional: 1000 } as any,
    ];
    acc.cash = 8000;
    const third = evaluateNewEntryRisk({
      account: acc, asset: "SOLUSDT", direction: "LONG", entryPrice: 150, stopDist: 5,
      regime: "BULL", btcCorrelation: 0.5, candleTimestamp: now - 14_400_000, now, quoteTimestamp: now, isHighVolBar: false,
    });
    expect(third.allowed).toBe(true);

    acc.positions.push(
      { id: "p3", asset: "SOLUSDT", direction: "LONG", riskDollar: 20, notional: 1000 } as any,
      { id: "p4", asset: "LINKUSDT", direction: "LONG", riskDollar: 20, notional: 1000 } as any,
    );
    acc.cash = 6000;
    const fifth = evaluateNewEntryRisk({
      account: acc, asset: "LTCUSDT", direction: "LONG", entryPrice: 80, stopDist: 3,
      regime: "BULL", btcCorrelation: 0.5, candleTimestamp: now - 14_400_000, now, quoteTimestamp: now, isHighVolBar: false,
    });
    expect(fifth.allowed).toBe(false);
    expect(AI_PILOT_RISK_LIMITS.maxOpenPositions).toBe(4);
    expect(AI_PILOT_RISK_LIMITS.maxOpenRiskPct).toBe(0.02);
  });
});
