import { expect,it } from "vitest";
import { replayCross, type ShadowAccount } from "../core/paper/shadow";
import { createInitialAccount } from "../core/paper/storage";
import { onlineTrend } from "../research/simulation/online";

it("Cross20 acts once on a closed crossover, limits risk and ignores stale quotes",()=>{
  const now=Math.floor(Date.now()/14400000)*14400000;
  const bars=Array.from({length:220},(_,i)=>{
    const price = i>=218 ? 105 : 100;
    return {timestamp:now-(219-i)*14400000,open:price,close:price,low:price-1,high:price+1,volume:10};
  });
  const a:ShadowAccount={...createInitialAccount(),signals:{},startedAt:now};
  replayCross(a,{BTCUSDT:bars},now);
  expect(a.positions).toHaveLength(1);
  const p=a.positions[0];
  expect(p.swingTrailingBars).toBe(20);
  expect((p.entryPrice-p.stopLoss)*p.sizeUnits).toBeLessThanOrEqual(40);
  bars[219].low=90;
  replayCross(a,{BTCUSDT:bars},now+600000);
  replayCross(a,{BTCUSDT:bars},now+900000);
  expect(a.positions).toHaveLength(0);
  expect(a.tradeHistory).toHaveLength(1);
  expect(()=>replayCross(a,{BTCUSDT:bars},now+14400000)).toThrow(/stale/);
});

it("online forecasts do not change if future closes change",()=>{
  const prices=Array.from({length:120},(_,i)=>100+Math.sin(i));
  const baseline=onlineTrend(prices,prices,prices,prices);
  prices[100]=900;
  expect(onlineTrend(prices,prices,prices,prices).slice(0,100)).toEqual(baseline.slice(0,100));
});
