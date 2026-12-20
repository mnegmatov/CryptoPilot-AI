// Standalone, offline replay. Never load a persisted account or contact Redis.
import { readFileSync,writeFileSync } from "node:fs";
import { BREAKOUT_UNIVERSE, BreakoutPaperService } from "../src/core/breakout-paper/service";
import { BreakoutStorageService, createInitialBreakoutAccount } from "../src/core/breakout-paper/storage";
import { V2_AD_CONFIG } from "../src/core/breakout-paper/strategy";
import type { Candle } from "../src/core/types";

const data = BREAKOUT_UNIVERSE.map(symbol =>
  readFileSync("data/historical/"+symbol.slice(0,-4)+"-spot.csv","utf8").trim().split("\n").map(line=>{
    const [timestamp,open,high,low,close,volume]=line.split(",").map(Number);
    return {timestamp,open,high,low,close,volume};
  }));
const report = ["# V2-AD на общем демосчёте BTC, ETH, SOL","",
  "Команда node_modules/.bin/vite-node scripts/replay-breakout.ts. По 10 000 USDT на сценарий, проверки на открытии и за миллисекунду до закрытия каждой четырёхчасовой свечи. Сервис получает только доступные на тот момент данные. Две проверки за свечу моделируют редкий опрос, возможны поздние стопы. Открытые позиции оценены по последней цене. Условные шорты без финансирования и заимствований. Последняя дата исключена.","",
  "| Начало | Конец | Издержки на сторону | Закрыто | Открыто | Доход % | Просадка % |",
  "|---|---|---:|---:|---:|---:|---:|"];
const realClock = Date.now;
const warn = console.warn;
async function run(start:string,end:string,cost:number){
  const account = createInitialBreakoutAccount();
  Object.assign(BreakoutStorageService,{
    acquireLease:async()=>({release:async()=>{}}),
    loadAccount:async()=>account,saveAccount:async()=>{},saveSnapshot:async()=>{}
  });
  const config={...V2_AD_CONFIG,feeRate:cost,slippageRate:cost};
  const step = 14400000;
  for(let i=60;i<data[0].length;i++){
    const ts=data[0][i].timestamp;
    if(ts<Date.parse(start)||ts>=Date.parse(end)) continue;
    for(const closing of [false,true]){
      Date.now=()=>ts+(closing?step-1:0);
      const feeds:Record<string,Candle[]>={},prices:Record<string,number>={};
      BREAKOUT_UNIVERSE.forEach((symbol,j)=>{
        const bar=data[j][i];
        if(bar.timestamp!==ts) throw Error("Misaligned input");
        feeds[symbol]=data[j].slice(i-59,i);
        feeds[symbol].push(closing ? bar : {...bar,high:bar.open,low:bar.open,close:bar.open,volume:0});
        prices[symbol]=closing ? bar.close : bar.open;
      });
      await BreakoutPaperService.executeCycle(config,feeds,prices);
    }
  }
  const check=account.initialBalance+account.realizedPnl+
    account.positions.reduce((s,p)=>s+p.unrealizedPnl-p.feesPaid,0);
  if(!Number.isFinite(check)||Math.abs(check-account.equity)>1e-5)throw Error("Accounting mismatch");
  report.push("| "+[start,end,(200*cost).toFixed(2)+"%",account.tradeHistory.length,account.positions.length,
    (account.equity/100-100).toFixed(2),account.stats.maxDrawdown.toFixed(2)].join(" | ")+" |");
}
try {
  console.warn=()=>{};
  for(const start of ["2021-03-01","2024-10-01","2026-09-20"])
    for(const cost of [.0005,.001])await run(start,"2026-12-19",cost);
} finally { Date.now=realClock; console.warn=warn; }
writeFileSync("research/reports/v2-ad.md",report.join("\n")+"\n");
