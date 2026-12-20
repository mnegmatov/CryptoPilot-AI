import { readFileSync, writeFileSync } from "node:fs";
import {
  prepare,
  simulate,
  bots,
  modes,
} from "../src/research/simulation/modes";
const feeds = ["BTC", "ETH", "SOL"].map((s) => {
  const bars = readFileSync("data/historical/" + s + "-spot.csv", "utf8")
    .trim()
    .split("\n")
    .map((line, i) => {
      const [timestamp, open, high, low, close, volume] = line
        .split(",")
        .map(Number);
      if (
        timestamp !== Date.UTC(2021, 0, 1) + i * 14400000 ||
        !(
          low > 0 &&
          low <= Math.min(open, close) &&
          high >= Math.max(open, close) &&
          volume >= 0
        )
      )
        throw Error(line);
      return { timestamp, open, high, low, close, volume };
    });
  if (bars.length !== 13068) throw Error(s);
  return prepare(s + "USDT", bars);
});
const lines = [
  "# Сравнение направлений на BTC, ETH и SOL",
  "",
  "Запуск из корня проекта через python3 scripts/history.py BTC ETH SOL и node_modules/.bin/vite-node scripts/modes.ts. Четырёхчасовые свечи Binance Spot. Конец каждого интервала исключён. Каждый период начинается с 10 000 USDT. История уже использовалась для исследования.",
  "Один общий счёт на комбинацию. Риск Cross20 0,4%, остальных 0,5% до издержек. Максимум две позиции, до 1% суммарного начального риска, без плеча. Блокировка входов при потерях 1,5% за сутки, 4% за неделю или просадке 10%. Просадка измерена по закрытиям, возможен выход за лимит. При остановке капитал может простаивать до конца теста.",
  "LONG и SHORT разрешают только одну сторону. BOTH допускает обе. ADAPTIVE требует совпадения направления EMA20 относительно EMA50, цены относительно EMA200 и наклона EMA200 за 30 баров. При расхождении вход запрещён.",
  "Вход по открытию следующей свечи. Для Cross20 используются пересечения EMA20/50 и трейлинг 20 свечей, для Model D откат к EMA20 и трейлинг 5 свечей. Breakout использует V2-AD, канал выхода 10 свечей и паузу в 5 баров. Стоп внутри свечи с учётом разрыва на открытии. В конце принудительное закрытие. Это единая симуляция, без задержек опроса, округления биржи, финансирования шортов и стоимости заимствований. Она отличается от прежнего двухразового опроса V2-AD и независимых портфельных сигналов.",
  "Дополнительный тест Breakout 0,25% проведён после превышения 10% просадки во всех четырёх исходных режимах. При 0,5% ранняя блокировка на просадке ограничивает количество сделок. Уменьшение размера позволяет дольше торговать. Это выбор по истории, требующий дальнейшего наблюдения. Вариант LONG 0,25% применяется только к новым позициям. Для Model D и Cross20 оставлен LONG.",
  "Базовые комиссия и проскальзывание по 0,05% на сторону, стресс по 0,1%. PF — отношение суммы выигрышей к сумме абсолютных потерь. Худшая сделка в USDT, остальные показатели дохода и просадки в процентах.",
  "",
];
for (const [start, end] of [
  ["2021-03-01", "2026-12-19"],
  ["2021-03-01", "2024-10-01"],
  ["2024-10-01", "2026-09-20"],
  ["2026-09-20", "2026-12-19"],
]) {
  lines.push(
    "## " + start + " — " + end,
    "",
    "| Бот | Режим | Сделки | Доход | Просадка | PF | Худшая потеря | Стресс | Просадка стресс |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const bot of bots)
    for (const cap of bot === "Breakout" ? [0.005, 0.0025] : [0.005])
      for (const mode of modes) {
        const run = (cost: number) =>
          simulate(
            feeds,
            bot,
            mode,
            Date.parse(start),
            Date.parse(end),
            cost,
            cap,
          );
        const a = run(0.0005),
          b = run(0.001);
        lines.push(
          "| " +
            [
              cap === 0.0025 ? "Breakout 0,25%" : bot,
              mode,
              a.count,
              ...[a.net, a.dd, a.pf, a.worst, b.net, b.dd].map((n) =>
                Number.isFinite(n) ? n.toFixed(2) : "—",
              ),
            ].join(" | ") +
            " |",
        );
      }
  lines.push("");
}
writeFileSync("research/reports/directions.md", lines.join("\n"));
