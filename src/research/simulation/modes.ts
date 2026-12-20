import { calculateATR, calculateEMA } from "../../core/quant/indicators";
import { allowEntry } from "../../core/paper/risk";
import { evaluateBreakoutLevels } from "../../core/breakout-paper/strategy";
import type { Candle } from "../../core/types";

export const bots = ["Model D", "Cross20", "Breakout"] as const;
export const modes = ["LONG", "SHORT", "BOTH", "ADAPTIVE"] as const;
type Bot = (typeof bots)[number];
type Mode = (typeof modes)[number];

export function prepare(asset: string, bars: Candle[]) {
  const c = bars.map((b) => b.close),
    fast = calculateEMA(c, 20),
    slow = calculateEMA(c, 50),
    macro = calculateEMA(c, 200),
    atr = calculateATR(bars, 14);
  return bars.map((b, i) => {
    if (i < 230) return null;
    const last = bars[i - 1];
    const breakout = evaluateBreakoutLevels(
      asset,
      bars.slice(i - 59, i),
      false,
      0,
    );
    const trend = Math.sign(fast[i - 1] - slow[i - 1]);
    const regime =
      trend === Math.sign(last.close - macro[i - 1]) &&
      trend === Math.sign(macro[i - 1] - macro[i - 31])
        ? trend
        : 0;
    const pull =
      trend === 1 &&
      last.close > macro[i - 1] &&
      last.low <= fast[i - 1] &&
      last.close > fast[i - 1]
        ? 1
        : trend === -1 &&
            last.close < macro[i - 1] &&
            last.high >= fast[i - 1] &&
            last.close < fast[i - 1]
          ? -1
          : 0;
    const cross =
      fast[i - 2] <= slow[i - 2] && trend === 1
        ? 1
        : fast[i - 2] >= slow[i - 2] && trend === -1
          ? -1
          : 0;
    const swing = (k: number) => ({
      low: Math.min(...bars.slice(i - k, i).map((x) => x.low)),
      high: Math.max(...bars.slice(i - k, i).map((x) => x.high)),
    });
    return {
      b,
      regime,
      atr: atr[i - 1],
      breakout,
      last,
      short: swing(5),
      long: swing(20),
      signals: {
        "Model D": pull,
        Cross20: cross,
        Breakout: !breakout.signal
          ? 0
          : breakout.signal.direction === "LONG"
            ? 1
            : -1,
      },
    };
  });
}
type Pos = {
  side: number;
  entry: number;
  stop: number;
  qty: number;
  fee: number;
  risk: number;
  index: number;
};
export function simulate(
  feeds: ReturnType<typeof prepare>[],
  bot: Bot,
  mode: Mode,
  start: number,
  end: number,
  cost: number,
  riskCap = 0.005,
) {
  const active = new Map<number, Pos>(),
    cooldown = new Map<number, number>(),
    history: { time: number; pnl: number }[] = [];
  let balance = 10000,
    equity = balance,
    peak = balance,
    dd = 0,
    wins = 0,
    losses = 0,
    worst = 0;
  const isBreak = bot === "Breakout";
  for (let i = 230; i < feeds[0].length; i++) {
    const now = feeds[0][i]!.b.timestamp;
    if (now < start || now >= end) continue;
    let available = balance,
      risk = 0;
    for (const p of active.values()) {
      available -= p.qty * p.entry;
      risk += p.risk;
    }
    // Reserve all simultaneous orders before using this bar's high or low.
    for (const [j, feed] of feeds.entries()) {
      const f = feed[i]!,
        side = f.signals[bot];
      if (
        !side ||
        active.has(j) ||
        active.size >= 2 ||
        i < (cooldown.get(j) ?? 0)
      )
        continue;
      if (
        (mode === "LONG" && side < 0) ||
        (mode === "SHORT" && side > 0) ||
        (mode === "ADAPTIVE" && side !== f.regime)
      )
        continue;
      if (!allowEntry(equity, peak, history, now)) continue;
      const entry = f.b.open * (1 + side * cost);
      const dist = isBreak
        ? 2 * f.breakout.atr14
        : Math.min(2.5 * f.atr, entry * 0.06);
      const budget = Math.min(
        equity * Math.min(riskCap, bot === "Cross20" ? 0.004 : 0.005),
        equity * 0.01 - risk,
      );
      if (isBreak && (budget / dist) * entry * (1 + cost) > available) continue;
      const qty = Math.min(budget / dist, available / (entry * (1 + cost)));
      if (!(qty > 0 && dist > 0 && Number.isFinite(qty))) continue;
      const fee = entry * qty * cost;
      active.set(j, {
        side,
        entry,
        qty,
        fee,
        stop: entry - side * dist,
        risk: qty * dist,
        index: i,
      });
      balance -= fee;
      available -= entry * qty + fee;
      risk += qty * dist;
    }
    let mark = 0;
    for (const [j, p] of active) {
      const f = feeds[j][i]!,
        b = f.b,
        long = p.side > 0;
      const swing = bot === "Cross20" ? f.long : f.short;
      if (!isBreak && i > p.index)
        p.stop = long
          ? Math.max(p.stop, swing.low)
          : Math.min(p.stop, swing.high);
      const channel =
        isBreak &&
        i > p.index + 1 &&
        (long
          ? f.last.close < f.breakout.ll10
          : f.last.close > f.breakout.hh10);
      const hit = long ? b.low <= p.stop : b.high >= p.stop;
      if (!channel && !hit && now + 14400000 < end) {
        mark += p.side * p.qty * (b.close - p.entry);
        continue;
      }
      const raw = channel
        ? b.open
        : hit
          ? long
            ? Math.min(b.open, p.stop)
            : Math.max(b.open, p.stop)
          : b.close;
      const exit = raw * (1 - p.side * cost);
      const pnl =
        p.side * (exit - p.entry) * p.qty - exit * p.qty * cost - p.fee;
      balance += pnl + p.fee;
      history.push({ time: now + 14400000 - 1, pnl });
      wins += Math.max(0, pnl);
      losses += Math.max(0, -pnl);
      worst = Math.max(worst, -pnl);
      active.delete(j);
      if (isBreak) cooldown.set(j, i + 5);
    }
    equity = balance + mark;
    peak = Math.max(peak, equity);
    dd = Math.max(dd, 100 * (1 - equity / peak));
  }
  if (
    active.size ||
    !Number.isFinite(equity) ||
    Math.abs(balance - 10000 - wins + losses) > 1e-5
  )
    throw Error("ledger");
  return {
    net: equity / 100 - 100,
    dd,
    count: history.length,
    pf: losses ? wins / losses : wins ? Infinity : 0,
    worst,
  };
}
