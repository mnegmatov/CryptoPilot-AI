import { expect, it } from "vitest";
import { crossedStop } from "../core/paper/observed-stop";
import { allowEntry } from "../core/paper/risk";
import { evaluateBreakoutLevels } from "../core/breakout-paper/strategy";
import { runCausalModelDSimulation } from "../research/simulation/engine";
import type { ResearchConfig } from "../research/types";

const bars = Array.from({length: 212}, (_,i) => ({
  timestamp: i*14400000, open: 100, close: 100, high: 101, low: 99,
  volume: 1000, closeTime: (i+1)*14400000-1, quoteVolume: 100000,
  tradesCount: 100, takerBuyVolume: 500, takerBuyQuoteVolume: 50000,
}));
const config: ResearchConfig = {
  symbol:"BTCUSDT", timeframe:"4h", startDate:"", endDate:"", initialBalance:10000,
  riskPerTradePercent:0.5, direction:"LONG_ONLY", takerFeeRate:0.0005, slippageRate:0.0005,
  atrMultiplier:2.5, trailingWindowBars:5, maxStopLossDistancePercent:6,
  splits:{devEnd:"",valEnd:""},
};

it("checks entry-bar stops, charges spread once and never re-enters at an earlier open",()=>{
  const data = structuredClone(bars);
  Object.assign(data[204],{close:103,high:104});
  Object.assign(data[205],{open:103,high:106,close:105,low:102});
  Object.assign(data[206],{open:105,high:107,close:107,low:80});
  Object.assign(data[207],{open:106,high:108,close:107,low:80});
  const result = runCausalModelDSimulation(data,config,"Breakout20");
  const [first,second] = result.trades;
  expect(first.entryBarIndex).toBe(205);
  expect(first.exitBarIndex).toBe(206);
  expect(second.entryBarIndex).toBe(207);
  expect(second.exitBarIndex).toBe(207);
  for(const t of result.trades) {
    expect(t.pnlNet).toBeCloseTo((t.exitPrice-t.entryPrice)*t.units-t.feePaid,8);
    expect(t.slippagePaid).toBeGreaterThan(0);
  }
  expect(result.equityCurve.at(-1)?.equity).toBeCloseTo(result.finalEquity,8);
});

it("does not reuse a pre-entry low but detects a recovered dip",()=>{
  const entry = bars[0];
  expect(crossedStop([entry],1,entry,"LONG",99.5)).toBe(false);
  expect(crossedStop([{...entry,low:98}],1,entry,"LONG",99.5)).toBe(true);
  expect(crossedStop([bars[1]],1,entry,"SHORT",100.5)).toBe(true);
});

it("uses the prior channel for the breakout exit",()=>{
  const levels = evaluateBreakoutLevels("BTCUSDT",[...bars,{...bars[0],low:85,close:90}],true,0);
  expect(levels.ll10).toBe(99);
});

it("blocks new entries after rolling losses or a 10% drawdown",()=>{
  const now=1000000000;
  expect(allowEntry(9850,10000,[{time:now,pnl:-150}],now)).toBe(false);
  expect(allowEntry(9600,10000,[{time:now-2*86400000,pnl:-400}],now)).toBe(false);
  expect(allowEntry(9000,10000,[],now)).toBe(false);
  expect(allowEntry(9600,10000,[{time:now-8*86400000,pnl:-400}],now)).toBe(true);
});
