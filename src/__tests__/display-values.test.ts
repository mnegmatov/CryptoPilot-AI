import { describe, expect, it } from "vitest";
import { formatQuote, quotePrecision } from "@/lib/quote";
import { compareAccount } from "@/core/paper/comparison";
import { createInitialBreakoutAccount } from "@/core/breakout-paper/storage";
import type { BreakoutPosition } from "@/core/breakout-paper/types";

describe("Terminal and bot display values", () => {
  it("keeps the same tick precision in the header and on the axis", () => {
    for (const [price, text] of [[47186.63,"$47,186.63"], [0.7707,"$0.7707"], [0.00000215,"$0.00000215"]] as const) {
      expect(formatQuote(price)).toBe(text);
      expect(quotePrecision(price)).toBe(text.split(".")[1].length);
    }
    expect(formatQuote(0)).toBe("—");
    expect(formatQuote(NaN)).toBe("—");
  });
  it("reconciles an open position with the snapshot and live equity, including entry fees once", () => {
    const account = createInitialBreakoutAccount();
    account.positions = [{asset:"BTCUSDT", entryPrice:100, currentPrice:96, units:2,
      direction:"LONG", feesPaid:0.1, unrealizedPnl:-8} as BreakoutPosition];
    account.equity = 9991.9;
    account.unrealizedPnl = -8;
    const snapshot = compareAccount(account,{});
    expect(snapshot.open).toBeCloseTo(-8.1);
    expect(snapshot.positions[0].quoted).toBe(false);
    const live = compareAccount(account,{BTCUSDT:102});
    expect(live.open).toBeCloseTo(3.9);
    expect(live.profit).toBeCloseTo(live.closed+live.open);
  });
});
