import type { Candle } from "../types";

export type EntryRange = Pick<Candle,"timestamp"|"low"|"high">;

// OHLC cannot establish whether an old extreme happened before a mid-bar fill.
// Only a fresh extreme proves a crossing on the entry bar.
export function crossedStop(bars: Candle[], entry: number, range: EntryRange | undefined,
  side: "LONG"|"SHORT", stop: number) {
  return bars.some(bar => {
    const full = bar.timestamp >= entry;
    const partial = range && range.timestamp === bar.timestamp;
    return side === "LONG"
      ? bar.low <= stop && (full || (partial && bar.low < range.low))
      : bar.high >= stop && (full || (partial && bar.high > range.high));
  });
}
