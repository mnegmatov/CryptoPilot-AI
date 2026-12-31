"use client";

import React, { useMemo, useState } from "react";
import { ArrowRight, BookOpen, Search, X } from "lucide-react";
import type { BotView } from "@/components/bots/AutoBotsView";

type LessonCategory = "Все" | "Основы" | "Индикаторы" | "Стратегии ботов" | "Риски и метрики";

const CATEGORIES: LessonCategory[] = [
  "Все",
  "Основы",
  "Индикаторы",
  "Стратегии ботов",
  "Риски и метрики",
];

const LESSONS: Array<{
  title: string;
  body: string;
  category: Exclude<LessonCategory, "Все">;
  botLink?: BotView;
}> = [
  { category: "Основы", title: "Что такое LONG?", body: "Покупка актива в расчёте на рост цены. Прибыль возникает, если цена продажи выше цены покупки (за вычетом комиссий и проскальзывания)." },
  { category: "Основы", title: "Что такое SHORT?", body: "Открытие позиции на падение цены. Прибыль возникает, если цена закрытия ниже цены входа. На фьючерсах учитывается ставка funding." },
  { category: "Основы", title: "Что такое свеча?", body: "Одна свеча показывает 4 цены за выбранный интервал: открытие, максимум, минимум и закрытие (OHLC), плюс объём торгов." },
  { category: "Основы", title: "Что такое таймфрейм?", body: "Длительность одной свечи (15m, 1H, 4H, 1D). Все автоматические боты CryptoPilot принимают решения только по ЗАКРЫТЫМ 4H-свечам." },
  { category: "Индикаторы", title: "EMA20, EMA50, EMA200", body: "Экспоненциальные скользящие средние, которые придают больший вес свежим ценам. EMA20 — быстрый тренд, EMA50 — средний, EMA200 — макротренд." },
  { category: "Индикаторы", title: "RSI, ATR и ADX", body: "RSI (0–100) оценивает перекупленность/перепроданность. ATR измеряет среднюю амплитуду движения для расчёта стопа. ADX показывает силу тренда." },
  { category: "Стратегии ботов", botLink: "cross20", title: "Vector", body: "Простая трендовая стратегия: вход при пересечении EMA20 и EMA50, выход по трейлинг-стопу из экстремумов последних 20 свечей." },
  { category: "Стратегии ботов", botLink: "breakout", title: "Afterburner", body: "Стратегия пробоя 20-свечного канала с фильтром повышенного объёма (≥1,2× среднего), стопом 2×ATR и выходом при возврате за 10-свечный канал." },
  { category: "Стратегии ботов", botLink: "model-d", title: "Cruise", body: "Следование за 4H-трендом на откатах к EMA20 с фильтром EMA200, начальным стопом 2,5×ATR и трейлингом по 5 закрытым свечам без фиксированного тейка." },
  { category: "Стратегии ботов", botLink: "ai-pilot", title: "Autopilot", body: "Седьмой бот, объединяющий определение рыночного режима, отбор сигналов и ML-фильтр качества (Meta-Labeling) под контролем независимого Risk Manager." },
  { category: "Риски и метрики", title: "Стоп-лосс", body: "Защитный уровень, при достижении которого позиция закрывается для ограничения убытка. При резком движении (гэпе) цена исполнения может быть хуже стопа." },
  { category: "Риски и метрики", title: "Трейлинг-стоп", body: "Динамический стоп, который подтягивается вслед за прибыльным движением и никогда не отодвигается в сторону увеличения убытка." },
  { category: "Риски и метрики", title: "Просадка (Drawdown)", body: "Максимальное падение баланса от предыдущего пика в процентах. Autopilot останавливает новые входы при просадке 10%." },
  { category: "Риски и метрики", title: "Profit Factor", body: "Отношение суммы всех прибыльных сделок к сумме всех убыточных. Ниже 1,0 — убыточно; выше 1,3 — устойчивый ориентир." },
  { category: "Риски и метрики", title: "Комиссии и Funding", body: "Биржа берёт комиссию за вход и выход (обычно 0,05% за сторону). На бессрочных фьючерсах каждые 8 часов начисляется funding." },
  { category: "Основы", title: "Почему бот иногда не торгует?", body: "Отсутствие сделок (WAIT) — нормальное поведение: бот пропускает боковик, слабый объём, аномальную волатильность или отклонённые ИИ сигналы." },
  { category: "Риски и метрики", title: "Почему прибыльная стратегия имеет убытки?", body: "Даже сильные трендовые стратегии часто имеют винрейт 35–48%: убытки режутся стопом, а прибыль формируется за счёт редких крупных трендов." },
];

export function LearnView({ onNavigateBot }: { onNavigateBot?: (view: BotView) => void }) {
  const [direction, setDirection] = useState<"LONG" | "SHORT">("LONG");
  const [entryPrice] = useState(100000);
  const [priceMovePct, setPriceMovePct] = useState(3);
  const [positionUsd, setPositionUsd] = useState(2000);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<LessonCategory>("Все");

  const filteredLessons = useMemo(() => {
    const q = query.trim().toLowerCase();
    return LESSONS.filter((l) => {
      if (category !== "Все" && l.category !== category) return false;
      if (q && !l.title.toLowerCase().includes(q) && !l.body.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [query, category]);

  const exitPrice = entryPrice * (1 + priceMovePct / 100);
  const rawDiffPct = direction === "LONG" ? priceMovePct : -priceMovePct;
  const grossPnl = positionUsd * (rawDiffPct / 100);
  const fees = positionUsd * 0.0005 * 2;
  const funding = direction === "SHORT" ? -positionUsd * 0.0001 : positionUsd * 0.0001;
  const netPnl = grossPnl - fees - funding;

  const candles = [
    { o: 40, h: 48, l: 36, c: 46 },
    { o: 46, h: 52, l: 43, c: 50 },
    { o: 50, h: 54, l: 44, c: 45 },
    { o: 45, h: 56, l: 44, c: 55 },
    { o: 55, h: 66, l: 53, c: 64 },
    { o: 64, h: 74, l: 61, c: 72 },
    { o: 72, h: 82, l: 69, c: 78 },
    { o: 78, h: 84, l: 70, c: 71 },
    { o: 71, h: 74, l: 63, c: 65 },
  ];

  return (
    <div className="flex-1 overflow-y-auto terminal-panel-scroll bg-[#0C0D0F] min-h-0 w-full max-w-full min-w-0">
      <div className="mx-auto max-w-7xl p-3.5 sm:p-5 lg:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5 text-[#F3F4F6]">
        <div className="border-b border-[#24272E] pb-4 space-y-1">
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-[#F59E0B]" />
            Справка и обучение
          </h1>
          <p className="text-xs text-[#8E95A2]">
            Простые объяснения всех понятий CryptoPilot AI и интерактивные примеры. Числа в симуляторе учебные.
          </p>
        </div>

        {/* Search & Category Chips */}
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="h-4 w-4 text-[#7C8494] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск по справке (EMA, просадка, SHORT...)"
                aria-label="Поиск по справке"
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#131518] border border-[#24272E] rounded-md pl-9 pr-9 text-xs text-[#F3F4F6] placeholder-[#7C8494] focus:outline-none focus:border-[#F59E0B]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Очистить поиск"
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-[#8E95A2] hover:text-[#F3F4F6]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex overflow-x-auto no-scrollbar gap-1.5">
              {CATEGORIES.map((cat) => {
                const isActive = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setCategory(cat)}
                    className={`min-h-[40px] sm:min-h-[34px] px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                      isActive
                        ? "bg-[#1A1D22] text-[#F59E0B] border-[#F59E0B]/40"
                        : "bg-[#131518] text-[#8E95A2] border-[#24272E] hover:text-[#F3F4F6]"
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          {filteredLessons.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#24272E] bg-[#131518]/50 p-8 text-center text-xs text-[#8E95A2]">
              По запросу ничего не найдено. Попробуйте сбросить фильтр.
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {filteredLessons.map((l) => (
                <article
                  key={l.title}
                  className="rounded-lg border border-[#24272E] bg-[#131518] p-4 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[13px] font-semibold text-[#F59E0B]">{l.title}</h3>
                      <span className="text-[10px] text-[#7C8494] shrink-0">{l.category}</span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#CBD5E1]">{l.body}</p>
                  </div>
                  {l.botLink && onNavigateBot && (
                    <button
                      type="button"
                      onClick={() => onNavigateBot(l.botLink!)}
                      className="self-start min-h-[36px] inline-flex items-center gap-1 text-xs font-medium text-[#F59E0B] hover:text-[#FBBF24] transition-colors"
                    >
                      <span>Открыть бота</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Interactive LONG vs SHORT simulator */}
        <section className="rounded-lg border border-[#F59E0B]/30 bg-[#131518] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Интерактивный симулятор LONG и SHORT</h2>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-[#F59E0B]/40 text-[#F59E0B] bg-[#F59E0B]/10">
              УЧЕБНЫЙ ПРИМЕР
            </span>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3 text-xs">
              <div className="flex gap-2">
                {(["LONG", "SHORT"] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={direction === d}
                    onClick={() => setDirection(d)}
                    className={`flex-1 min-h-[44px] rounded-md border font-semibold transition-colors active:scale-[0.98] ${
                      direction === d
                        ? d === "LONG"
                          ? "bg-[#10B981]/15 border-[#10B981]/50 text-[#10B981]"
                          : "bg-[#F43F5E]/15 border-[#F43F5E]/50 text-[#F43F5E]"
                        : "bg-[#0C0D0F] border-[#24272E] text-[#8E95A2]"
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <label className="block space-y-1.5">
                <span className="text-[#8E95A2]">
                  Изменение цены:{" "}
                  <b className="font-mono text-[#F3F4F6]">
                    {priceMovePct >= 0 ? "+" : ""}
                    {priceMovePct}%
                  </b>{" "}
                  (вход $100 000 → выход ${exitPrice.toLocaleString("ru-RU")})
                </span>
                <input
                  type="range"
                  min={-10}
                  max={10}
                  step={0.5}
                  value={priceMovePct}
                  onChange={(e) => setPriceMovePct(Number(e.target.value))}
                  className="w-full accent-[#F59E0B]"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-[#8E95A2]">
                  Размер позиции: <b className="font-mono text-[#F3F4F6]">${positionUsd.toLocaleString("ru-RU")}</b>
                </span>
                <input
                  type="range"
                  min={500}
                  max={10000}
                  step={500}
                  value={positionUsd}
                  onChange={(e) => setPositionUsd(Number(e.target.value))}
                  className="w-full accent-[#F59E0B]"
                />
              </label>
            </div>

            <div className="rounded-md border border-[#24272E] bg-[#0C0D0F] p-3.5 text-xs space-y-1.5 font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#8E95A2]">Валовый результат</span>
                <span>
                  {grossPnl >= 0 ? "+" : ""}
                  {grossPnl.toFixed(2)} USDT
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E95A2]">Комиссии (0,05%×2)</span>
                <span className="text-[#F43F5E]">−{fees.toFixed(2)} USDT</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E95A2]">Funding (пример 8ч)</span>
                <span>
                  {funding > 0 ? `−${funding.toFixed(2)}` : `+${Math.abs(funding).toFixed(2)}`} USDT
                </span>
              </div>
              <div className="flex justify-between border-t border-[#24272E] pt-2 text-sm font-semibold">
                <span className="font-sans">Чистый итог</span>
                <span className={netPnl >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"}>
                  {netPnl >= 0 ? "+" : ""}
                  {netPnl.toFixed(2)} USDT
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Annotated Strategy Example SVG */}
        <section className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Схема входа на откате к EMA20 и выхода по трейлинг-стопу</h2>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-[#F59E0B]/40 text-[#F59E0B] bg-[#F59E0B]/10">
              УЧЕБНЫЙ ПРИМЕР
            </span>
          </div>
          <svg
            viewBox="0 0 600 200"
            className="w-full h-auto bg-[#0C0D0F] rounded border border-[#24272E]"
            role="img"
            aria-label="Учебный пример свечного графика с точками входа и выхода"
          >
            <path
              d="M 40 155 Q 200 135, 320 105 T 550 92"
              fill="none"
              stroke="#F59E0B"
              strokeWidth="1.8"
              strokeDasharray="4 3"
            />
            <text x="415" y="138" fill="#F59E0B" fontSize="11" fontFamily="monospace">
              EMA20
            </text>
            {candles.map((k, idx) => {
              const x = 60 + idx * 58;
              const up = k.c >= k.o;
              const sy = (v: number) => 175 - v * 1.65;
              const col = up ? "#10B981" : "#F43F5E";
              return (
                <g key={idx}>
                  <line x1={x} y1={sy(k.h)} x2={x} y2={sy(k.l)} stroke={col} strokeWidth="1.5" />
                  <rect
                    x={x - 10}
                    y={Math.min(sy(k.o), sy(k.c))}
                    width="20"
                    height={Math.max(4, Math.abs(sy(k.o) - sy(k.c)))}
                    fill={col}
                    rx="1"
                  />
                </g>
              );
            })}
            <circle cx={60 + 3 * 58} cy={175 - 55 * 1.65} r="5" fill="#10B981" stroke="#0C0D0F" strokeWidth="1.5" />
            <line x1={60 + 3 * 58} y1={175 - 55 * 1.65 - 6} x2={60 + 3 * 58} y2={28} stroke="#10B981" strokeWidth="1" strokeDasharray="2 2" />
            <text x={60 + 3 * 58 - 32} y={22} fill="#10B981" fontSize="11" fontFamily="monospace">
              ВХОД LONG
            </text>
            <circle cx={60 + 8 * 58} cy={175 - 65 * 1.65} r="5" fill="#F43F5E" stroke="#0C0D0F" strokeWidth="1.5" />
            <line x1={60 + 8 * 58} y1={175 - 65 * 1.65 + 6} x2={60 + 8 * 58} y2={170} stroke="#F43F5E" strokeWidth="1" strokeDasharray="2 2" />
            <text x={60 + 8 * 58 - 40} y={185} fill="#F43F5E" fontSize="11" fontFamily="monospace">
              ВЫХОД СТОП
            </text>
          </svg>
        </section>
      </div>
    </div>
  );
}
