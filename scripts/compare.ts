import { portfolio } from "../src/research/simulation/portfolio";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { runCausalModelDSimulation as simulate } from "../src/research/simulation/engine";
const portfolios = new Map<string, {normal: Parameters<typeof portfolio>[0]; lag: Parameters<typeof portfolio>[0]; stress: Parameters<typeof portfolio>[0]}>();

const extra = process.argv.includes("--extra");
const report = [
  "# Сравнение стратегий на Binance Spot, 4 часа",
  "",
  "Запуск из корня проекта через python3 scripts/history.py и node_modules/.bin/vite-node scripts/compare.ts.",
  "Периоды UTC с исключённой правой границей. Перед каждым периодом 205 свечей прогрева. Счета независимые, по 10 000 USDT, только покупки без плеча. Риск до издержек 0,5% на вход. Стоп 2,5 ATR до 6%, затем минимум пяти свечей. Выход на конце периода принудительный.",
  "Издержки на сторону в базовом сценарии 0,05% комиссии и 0,05% проскальзывания. В стрессовом 0,10% и 0,10%. Просадка по закрытиям. PF равен сумме выигрышей, делённой на сумму абсолютных потерь. Удержание использует весь капитал с базовыми расходами.",
  "Cross покупает пересечение EMA20 вверх через EMA50. Breakout20 покупает закрытие выше предыдущих 20 максимумов и EMA200. Filtered добавляет к Model D рост EMA200 за 30 баров и разрыв EMA20–EMA50 больше ATR. Все используют одинаковые выходы. Breakout20 отличается от V2-AD.",
  "Swing12 и Swing20 меняют окно трейлинга Model D на 12 и 20 свечей. Range55 использует пробой 55 свечей выше EMA200, Cross20 — пересечение EMA20/50. Оба используют трейлинг 20 свечей. ML фильтрует Model D онлайн-логистической регрессией на шести следующих свечах, обучаясь только на завершённых исходах.",
  "Данные до сентября 2026 уже изучались. Последний короткий период выделен для дополнительной проверки. Все результаты исследовательские.",
  "",
];
for (const symbol of (extra ? ["BNB","XRP","ADA"] : ["BTC","ETH","SOL"])) {
  const csv = readFileSync("data/historical/"+symbol+"-spot.csv","utf8");
  const data = csv.trim().split("\n").map((line,i)=>{
    const [timestamp,open,high,low,close,volume] = line.split(",").map(Number);
    if (timestamp !== Date.UTC(2021,0,1)+i*14400000 ||
        !(low>0 && low<=Math.min(open,close) && high>=Math.max(open,close) && volume>=0 && Number.isFinite(high)))
      throw Error(symbol+" bad bar "+line);
    return {timestamp,open,high,low,close,volume,closeTime:timestamp+14399999,
      quoteVolume:0,tradesCount:0,takerBuyVolume:0,takerBuyQuoteVolume:0};
  });
  if(data.length!==13068) throw Error("Incomplete dataset");
  report.push("## "+symbol+"USDT", "", "SHA256 "+createHash("sha256").update(csv).digest("hex"),"",
    "| Период | Стратегия | Сделок | Доход % | PF | Просадка % | Стресс % | Удержание % |",
    "|---|---|---:|---:|---:|---:|---:|---:|");
  const dates=["2021-03-01","2023-07-01","2024-10-01","2026-09-20","2026-12-19"];
  for (const [startDate,endDate] of [...dates.slice(1).map((end,i)=>[dates[i],end]),[dates[0],dates[4]]]){
    const bars=data.filter(b=>b.timestamp>=Date.parse(startDate)-205*14400000 && b.timestamp<Date.parse(endDate));
    const hold=100*(bars[bars.length-1].close/bars[205].open*(.9995/1.0005)**2-1);
    for(const strategy of ["ModelD","Filtered","Cross","Breakout20","ML","Swing12","Swing20","Range55","Cross20"] as const){
      const run=(cost:number, delay:0|1=0)=>simulate(bars,{symbol,timeframe:"4h",startDate,endDate,initialBalance:10000,
        riskPerTradePercent:.5,direction:"LONG_ONLY",takerFeeRate:cost,slippageRate:cost,
        atrMultiplier:2.5,trailingWindowBars:5,maxStopLossDistancePercent:6,
        splits:{devEnd:"2023-06-30",valEnd:"2024-09-30"}},strategy,delay);
      const r=run(.0005), stress=run(.001);
      const key = [startDate+" – "+endDate,strategy].join(" | ");
      const group = portfolios.get(key) ?? {normal:[],stress:[],lag:[]};
      group.normal.push({bars,trades:r.trades});
      group.stress.push({bars,trades:stress.trades});
      group.lag.push({bars,trades:run(.0005,1).trades});
      portfolios.set(key,group);
      const wins=r.trades.reduce((s,t)=>s+Math.max(0,t.pnlNet),0);
      const losses=r.trades.reduce((s,t)=>s+Math.max(0,-t.pnlNet),0);
      if(Math.abs(r.finalEquity-10000-wins+losses)>1e-6) throw Error("Accounting mismatch");
      report.push("| "+[startDate+" – "+endDate,strategy,r.trades.length,r.netPnlPercent.toFixed(2),
        losses?(wins/losses).toFixed(2):"—",r.maxDrawdownPercent.toFixed(2),stress.netPnlPercent.toFixed(2),hold.toFixed(2)].join(" | ")+" |");
    }
  }
  report.push("");
}
report.push("## Общий счёт 10 000 USDT","",
  "Последовательность входов соответствует порядку активов в отчёте. До двух позиций, 1% суммарного начального риска. Лимиты на новые входы по реализованным потерям 1,5% за 24 часа, 4% за 7 дней и по просадке 10%. Позиции занимают капитал до конца свечи выхода. Пропущенные сделки не заменяются до следующего независимого сигнала из симулятора. Исполнение по открытию предполагает отсутствие задержки планировщика. В отдельном сценарии входы задержаны на целую свечу (4 часа), стопы исполняются без задержки при базовых издержках. Каждый период начинается с нового счёта. Стресс и задержка считаются отдельно.",
  "", "| Период | Стратегия | Сделок | Доход % | PF | Просадка % | Стресс % | Задержка % |",
  "|---|---|---:|---:|---:|---:|---:|---:|");
for(const [key,group] of portfolios){
  if(key.endsWith("Cross20")) {
    const low=portfolio(group.normal,.0005,.004);
    report.push("| "+[key+" (0.4%)",low.count,low.net.toFixed(2),low.pf.toFixed(2),low.dd.toFixed(2),portfolio(group.stress,.001,.004).net.toFixed(2),portfolio(group.lag,.0005,.004).net.toFixed(2)].join(" | ")+" |");
  }
  const r=portfolio(group.normal,.0005), stress=portfolio(group.stress,.001);
  report.push("| "+[key,r.count,r.net.toFixed(2),r.pf.toFixed(2),r.dd.toFixed(2),stress.net.toFixed(2),portfolio(group.lag,.0005).net.toFixed(2)].join(" | ")+" |");
}
report.push("");
writeFileSync(extra ? "research/reports/spot-extra.md" : "research/reports/spot-comparison.md",report.join("\n"));
