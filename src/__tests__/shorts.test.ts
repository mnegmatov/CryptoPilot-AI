import { afterEach, expect, it, vi } from "vitest";
import { newShortBook, replayShorts } from "../core/paper/shorts";
import { compareAccount } from "../core/paper/comparison";
import { BOT_UNIVERSE } from "../core/paper/universe";
import { BREAKOUT_UNIVERSE } from "../core/breakout-paper/service";

const now = Date.parse("2026-12-22T20:00:00Z");
function feeds(price:number) {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  return Object.fromEntries(["BTCUSDT","ETHUSDT","SOLUSDT"].map((asset,j)=>[asset,
    Array.from({length:220},(_,i)=>{
      const close = j===0 && i>=218 ? price : 100;
      return {timestamp:now+(i-219)*14400000,open:i===219?close:100,close,
        high:Math.max(i===219?close:100,close)+1,low:Math.min(i===219?close:100,close)-1,
        volume:i===218?5000:1000};
    })]));
}
afterEach(()=>{vi.useRealTimers()});
it("opens only one short per account, marks PnL and stops without re-entry",async()=>{
  const data = feeds(95);
  const b = newShortBook();
  await replayShorts(b,data);
  await replayShorts(b,data);
  const accounts = [b.cross,b.model,b.breakout];
  accounts.forEach((a,i)=>{
    const m = compareAccount(a,{BTCUSDT:93});
    expect(m.positions).toHaveLength(1);
    const p = m.positions[0];
    expect(p.side).toBe("SHORT");
    expect(p.pnl).toBeGreaterThan(0);
    expect((p.stop-p.entry)*p.units).toBeLessThanOrEqual([40,50,25][i]+0.001);
  });
  Object.assign(data.BTCUSDT.at(-1)!,{high:110,close:109});
  await replayShorts(b,data);
  await replayShorts(b,data);
  for(const a of accounts){
    expect(a.positions).toHaveLength(0);
    expect(a.tradeHistory).toHaveLength(1);
    expect(a.equity).toBeLessThan(10000);
  }
});
it("ignores long setups and rejects stale feeds",async()=>{
  const data = feeds(105);
  const b = newShortBook();
  await replayShorts(b,data);
  for(const a of [b.cross,b.model,b.breakout]) expect(a.positions).toHaveLength(0);
  vi.setSystemTime(now+14400000);
  await expect(replayShorts(b,data)).rejects.toThrow("stale");
});

it("shares 13-coin BOT_UNIVERSE across all bots and trades newly added altcoins within max-2 cap", async () => {
  expect(BOT_UNIVERSE).toHaveLength(13);
  expect(BREAKOUT_UNIVERSE).toEqual(BOT_UNIVERSE);

  vi.useFakeTimers();
  vi.setSystemTime(now);
  const expanded = Object.fromEntries(
    ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT"].map((asset) => [
      asset,
      Array.from({ length: 220 }, (_, i) => {
        const isBreakoutBar = i >= 218 && ["XRPUSDT", "DOGEUSDT", "SUIUSDT"].includes(asset);
        const close = isBreakoutBar ? 95 : 100;
        return {
          timestamp: now + (i - 219) * 14400000,
          open: i === 219 ? close : 100,
          close,
          high: Math.max(i === 219 ? close : 100, close) + 1,
          low: Math.min(i === 219 ? close : 100, close) - 1,
          volume: i === 218 ? 5000 : 1000,
        };
      }),
    ])
  );

  const b = newShortBook();
  await replayShorts(b, expanded);

  for (const acc of [b.cross, b.model, b.breakout]) {
    expect(acc.positions.length).toBeLessThanOrEqual(2);
  }
  expect(b.breakout.positions.length).toBeGreaterThanOrEqual(1);
  expect(b.breakout.positions.every((p) => ["XRPUSDT", "DOGEUSDT", "SUIUSDT"].includes(p.asset))).toBe(true);
});
