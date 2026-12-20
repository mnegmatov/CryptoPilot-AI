import type { PersistentPaperAccount } from "./storage";
import type { BreakoutAccount } from "../breakout-paper/types";

export function compareAccount(
  a: PersistentPaperAccount | BreakoutAccount,
  prices: Record<string, number>,
) {
  const positions = a.positions.map((p) => {
    const symbol = p.asset.replace("/", "");
    const units = "units" in p ? p.units : p.sizeUnits;
    const side = "direction" in p ? p.direction : p.type;
    const quoted = prices[symbol] > 0 && Number.isFinite(prices[symbol]);
    const price = quoted ? prices[symbol] : p.currentPrice;
    const openFee = "feesPaid" in p ? p.feesPaid : (p.openFee ?? 0);
    const pnl = quoted
      ? (price - p.entryPrice) * units * (side === "LONG" ? 1 : -1)
      : p.unrealizedPnl;
    return {
      id: p.id,
      symbol,
      side,
      units,
      price,
      quoted,
      pnl,
      net: pnl - openFee,
      entry: p.entryPrice,
      stop: "stopPrice" in p ? p.stopPrice : p.stopLoss,
      time: "entryTimestamp" in p ? p.entryTimestamp : p.openedAt,
    };
  });
  const trades = a.tradeHistory
    .map((t) =>
      "netPnl" in t
        ? {
            id: t.id,
            symbol: t.asset,
            side: t.direction,
            entry: t.entryPrice,
            exit: t.exitPrice,
            units: t.quantity,
            time: t.entryTimestamp,
            end: t.exitTimestamp,
            fees: t.fees,
            pnl: t.netPnl,
            reason: t.exitReason,
          }
        : {
            id: t.id,
            symbol: t.asset,
            side: t.type,
            entry: t.entryPrice,
            exit: t.exitPrice,
            units: t.sizeUnits,
            time: t.openedAt,
            end: t.closedAt,
            fees: (t.openFee ?? 0) + (t.exitFee ?? 0),
            pnl: t.realizedPnl,
            reason: t.closeReason,
          },
    )
    .sort((x, y) => (y.end ?? 0) - (x.end ?? 0));
  const equity =
    a.equity - a.unrealizedPnl + positions.reduce((sum, p) => sum + p.pnl, 0);
  const closed = trades.reduce((sum, t) => sum + t.pnl, 0);
  const open = positions.reduce((sum, p) => sum + p.net, 0);
  const profit = equity - a.initialBalance;
  return {
    positions,
    trades,
    equity,
    profit,
    closed,
    open,
    percent: (100 * profit) / a.initialBalance,
    winRate: trades.length
      ? (trades.filter((t) => t.pnl > 0).length * 100) / trades.length
      : null,
  };
}
