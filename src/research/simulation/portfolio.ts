import { allowEntry } from "../../core/paper/risk";
import type { RawHistoricalCandle, ResearchTrade } from "../types";

// Replay independent signals on one account. Entry sizing reads only prices and
// stops known at the open. Positions exiting later in this bar still reserve cash.
export function portfolio(series: {bars: RawHistoricalCandle[]; trades: ResearchTrade[]}[], cost: number, riskFraction = 0.005) {
  const sources = series.map(s=>({...s, starts:new Map(s.trades.map(t=>[t.entryBarIndex,t]))}));
  const active = new Map<number,{trade:ResearchTrade; units:number; risk:number}>();
  const history: {time:number; pnl:number}[] = [];
  let balance=10000, peak=balance, equity=balance, dd=0;
  let wins=0, losses=0;
  for(let i=205;i<sources[0].bars.length;i++){
    const now=sources[0].bars[i].timestamp;
    let available=balance, risk=0;
    for(const {trade,units,risk:r} of active.values()){
      available-=trade.entryPrice*units;
      risk+=r;
    }
    for(const [j,source] of sources.entries()){
      if(source.bars[i].timestamp!==now) throw Error("Misaligned portfolio");
      const trade=source.starts.get(i);
      if(!trade || active.has(j) || active.size>=2 || !allowEntry(equity,peak,history,now)) continue;
      const distance=trade.entryPrice-trade.initialStopLoss;
      if(!(distance>0 && trade.direction==="LONG")) throw Error("Long-only replay");
      const budget=Math.min(equity*riskFraction,equity*.01-risk);
      const units=Math.min(budget/distance, available/(trade.entryPrice*(1+cost)));
      if(!(units>0)) continue;
      active.set(j,{trade,units,risk:units*distance});
      available-=trade.entryPrice*units*(1+cost);
      balance-=trade.entryPrice*units*cost;
      risk+=units*distance;
    }
    let unrealized=0;
    for(const [j,{trade,units}] of active){
      if(trade.exitBarIndex===i){
        const pnl=units*(trade.exitPrice*(1-cost)-trade.entryPrice*(1+cost));
        balance+=units*(trade.exitPrice*(1-cost)-trade.entryPrice);
        history.push({time:now+14400000-1,pnl});
        wins+=Math.max(0,pnl);
        losses+=Math.max(0,-pnl);
        active.delete(j);
      }else{
        unrealized+=units*(sources[j].bars[i].close-trade.entryPrice);
      }
    }
    equity=balance+unrealized;
    peak=Math.max(peak,equity);
    dd=Math.max(dd,100*(1-equity/peak));
  }
  if(active.size || Math.abs(balance-10000-wins+losses)>1e-6) throw Error("Unsettled portfolio");
  return {count:history.length,net:(balance-10000)/100,dd,pf:losses?wins/losses:0};
}
