import type { PaperPosition } from "../types";
import type { BreakoutClosedTrade, BreakoutPosition } from "../breakout-paper/types";

export interface TradeCycle {
  recordedAt: number;
  source: "reset" | "snapshot";
  tradeHistory: (PaperPosition | BreakoutClosedTrade)[];
  positions: (PaperPosition | BreakoutPosition)[];
}

type Ledger = Pick<TradeCycle, "positions" | "tradeHistory"> & { archive?: TradeCycle[] };

// Caller commits this alongside the new balance under the existing account lease.
// An open position at reset has no execution price or realized PnL.
export function archiveCycle(account: Ledger, source: TradeCycle["source"] = "reset", recordedAt = Date.now()) {
  const prior = account.archive ?? [];
  if (!account.positions.length && !account.tradeHistory.length) return prior;
  const cycle = { source, recordedAt, positions: account.positions, tradeHistory: account.tradeHistory };
  return [structuredClone(cycle), ...prior];
}
