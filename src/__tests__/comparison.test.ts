import { expect, it } from "vitest";
import { compareAccount } from "../core/paper/comparison";
import { createInitialAccount } from "../core/paper/storage";
import { createInitialBreakoutAccount } from "../core/breakout-paper/storage";
import type { PaperPosition } from "../core/types";
import type { BreakoutPosition } from "../core/breakout-paper/types";

it("replaces the old mark and counts the long entry fee once", () => {
  const a = createInitialAccount();
  a.equity = 10009;
  a.unrealizedPnl = 10;
  a.positions = [
    {
      asset: "BTC/USDT",
      type: "LONG",
      entryPrice: 100,
      currentPrice: 105,
      sizeUnits: 2,
      unrealizedPnl: 10,
      openFee: 1,
    } as PaperPosition,
  ];
  expect(compareAccount(a, { BTCUSDT: 110 })).toMatchObject({
    equity: 10019,
    profit: 19,
    open: 19,
    closed: 0,
    winRate: null,
  });
  expect(compareAccount(a, { BTCUSDT: 0 }).equity).toBe(10009);
  expect(a.positions[0].currentPrice).toBe(105);
});
it("marks shorts in the opposite direction and uses net closed results", () => {
  const a = createInitialBreakoutAccount();
  a.equity = 9996;
  a.positions = [
    {
      asset: "SOLUSDT",
      direction: "SHORT",
      entryPrice: 100,
      currentPrice: 100,
      units: 2,
      feesPaid: 1,
      unrealizedPnl: 0,
    } as BreakoutPosition,
  ];
  a.tradeHistory = [{ netPnl: -3 } as (typeof a.tradeHistory)[number]];
  expect(compareAccount(a, { SOLUSDT: 95 })).toMatchObject({
    open: 9,
    closed: -3,
    profit: 6,
    winRate: 0,
  });
});
