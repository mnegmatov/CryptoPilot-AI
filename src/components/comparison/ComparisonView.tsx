"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BarChart2, ChevronRight, RefreshCw } from "lucide-react";
import type { BotView } from "@/components/bots/AutoBotsView";
import { MetricTooltip } from "@/components/ui/MetricTooltip";
import { fmtDate, fmtPct, fmtSignedUsd, fmtUsd, pnlColor } from "@/lib/format";
import { ComparisonEquityChart } from "./ComparisonEquityChart";
import type { BotComparisonRow, ComparisonPeriodKey, BotPeriodMetrics } from "@/app/api/comparison/route";

interface ComparisonPayload {
  success: boolean;
  generatedAt: number;
  bots: BotComparisonRow[];
  differentStartDatesWarning: boolean;
  startSpreadDays: number;
  buyHold24h: Array<{ symbol: string; price: number; change24hPct: number }>;
  independentAccountsNotice: string;
}

type SortKey = "return" | "drawdown" | "stability";
type PeriodKey = ComparisonPeriodKey;

const PERIOD_LABELS: Record<PeriodKey, string> = {
  "24h": "24ч",
  "7d": "7д",
  "30d": "30д",
  "90d": "90д",
  "1y": "1г",
  all: "Всё время",
};

function mapBotIdToView(id: string): BotView {
  if (id === "ai-pilot") return "ai-pilot";
  if (id === "cross20-long") return "cross20";
  if (id === "breakout-long") return "breakout";
  if (id === "model-d-long") return "model-d";
  if (id.includes("short")) return "shorts";
  return "overview";
}

function getBotMetrics(b: BotComparisonRow, period: PeriodKey): BotPeriodMetrics {
  if (period === "all" || !b.periods?.[period]) {
    return {
      returnPct: b.returnPct,
      netProfit: b.netProfit,
      closedTrades: b.closedTrades,
      winRatePct: b.winRatePct,
      profitFactor: b.profitFactor,
    };
  }
  return b.periods[period];
}

export function ComparisonView({
  onSelectBot,
}: {
  onSelectBot?: (view: BotView) => void;
}) {
  const [data, setData] = useState<ComparisonPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SortKey>("return");
  const [period, setPeriod] = useState<PeriodKey>("all");
  const [viewMode, setViewMode] = useState<"current" | "archive">("current");

  const load = async () => {
    try {
      const res = await fetch("/api/comparison", { cache: "no-store" });
      const json = (await res.json()) as ComparisonPayload;
      if (!res.ok || !json.success) throw new Error("Ошибка загрузки сравнения");
      setData(json);
      setError(null);
    } catch (e: any) {
      setError(e?.message || "Нет связи с сервером");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 20000);
    return () => clearInterval(timer);
  }, []);

  const sortedBots = useMemo(() => {
    const list = [...(data?.bots ?? [])];
    list.sort((a, b) => {
      const ma = getBotMetrics(a, period);
      const mb = getBotMetrics(b, period);
      if (sortBy === "return") return (mb.returnPct ?? -999) - (ma.returnPct ?? -999);
      if (sortBy === "drawdown") return (a.maxDrawdownPct ?? 999) - (b.maxDrawdownPct ?? 999);
      return (mb.profitFactor ?? -1) - (ma.profitFactor ?? -1);
    });
    return list;
  }, [data, sortBy, period]);

  const maxAbsRet = Math.max(...sortedBots.map((b) => Math.abs(getBotMetrics(b, period).returnPct ?? 0)), 1);

  const openBot = (botId: string) => {
    if (!onSelectBot) return;
    onSelectBot(mapBotIdToView(botId));
  };

  return (
    <div className="flex-1 overflow-y-auto terminal-panel-scroll bg-[#0C0D0F] min-h-0 w-full max-w-full min-w-0">
      <div className="mx-auto max-w-7xl p-3.5 sm:p-5 lg:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5 text-[#F3F4F6]">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#24272E] pb-4">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold flex items-center gap-2">
              <BarChart2 className="h-5 w-5 text-[#F59E0B]" />
              Сводка всех 7 ботов
            </h1>
            <p className="text-xs text-[#8E95A2]">
              {data?.independentAccountsNotice ?? "Каждый бот работает на отдельном виртуальном счёте 10 000 USDT."}
              {onSelectBot && " Нажмите на любого бота, чтобы открыть детали."}
            </p>
          </div>
          <button
            type="button"
            onClick={load}
            className="min-h-[44px] sm:min-h-[38px] px-3.5 flex items-center justify-center gap-1.5 rounded-md bg-[#131518] border border-[#24272E] text-xs text-[#CBD5E1] hover:border-[#F59E0B] self-start active:scale-[0.98]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Обновить
          </button>
        </div>

        {error && (
          <div role="alert" className="rounded-md border border-[#F43F5E]/40 bg-[#F43F5E]/10 p-3 text-xs text-[#F43F5E]">
            {error}
          </div>
        )}

        {data?.differentStartDatesWarning && (
          <div className="rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 text-xs text-[#F59E0B] flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Внимание: боты запущены в разные даты (разница {data.startSpreadDays} дн.). Сравнивайте доходность с учётом времени работы.
            </span>
          </div>
        )}

        {/* Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex overflow-x-auto no-scrollbar gap-1 bg-[#131518] p-0.5 rounded-md border border-[#24272E] max-w-full">
            {(
              [
                ["24h", "24ч"],
                ["7d", "7д"],
                ["30d", "30д"],
                ["90d", "90д"],
                ["1y", "1г"],
                ["all", "Всё время"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                aria-pressed={period === k}
                onClick={() => setPeriod(k)}
                className={`min-h-[38px] sm:min-h-[32px] px-2.5 py-1 rounded whitespace-nowrap transition-colors active:scale-[0.98] ${
                  period === k
                    ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40 font-medium"
                    : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
            <div className="flex gap-1 bg-[#131518] p-0.5 rounded-md border border-[#24272E]">
              <button
                type="button"
                aria-pressed={viewMode === "current"}
                onClick={() => setViewMode("current")}
                className={`min-h-[38px] sm:min-h-[32px] px-2.5 py-1 rounded whitespace-nowrap transition-colors ${
                  viewMode === "current"
                    ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40 font-medium"
                    : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
                }`}
              >
                Текущий цикл
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "archive"}
                onClick={() => setViewMode("archive")}
                className={`min-h-[38px] sm:min-h-[32px] px-2.5 py-1 rounded whitespace-nowrap transition-colors ${
                  viewMode === "archive"
                    ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40 font-medium"
                    : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
                }`}
              >
                Архивы
              </button>
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Сортировка ботов"
              className="min-h-[44px] sm:min-h-[34px] flex-1 sm:flex-none bg-[#131518] border border-[#24272E] rounded-md px-3 py-2 sm:py-1 text-xs leading-normal text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B] truncate"
            >
              <option value="return">По доходности</option>
              <option value="drawdown">По мин. просадке</option>
              <option value="stability">По Profit Factor</option>
            </select>
          </div>
        </div>

        {period !== "all" && (
          <p className="text-[11px] text-[#8E95A2]">
            Фильтр «{PERIOD_LABELS[period]}» показывает закрытые сделки за окно. Капитал и просадка отображаются за весь текущий цикл.
          </p>
        )}

        {/* Mobile Cards (< md) */}
        <div className="md:hidden space-y-2.5">
          {loading ? (
            [1, 2, 3].map((i) => (
              <div key={i} className="animate-pulse rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2">
                <div className="h-4 bg-[#1A1D22] rounded w-1/2" />
                <div className="h-6 bg-[#1A1D22] rounded w-1/3" />
              </div>
            ))
          ) : (
            sortedBots.map((b) => {
              const m = getBotMetrics(b, period);
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => openBot(b.id)}
                  className="w-full text-left rounded-lg border border-[#24272E] bg-[#131518] hover:border-[#323640] active:bg-[#1A1D22] p-3.5 space-y-2.5 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-semibold text-[#F3F4F6]">{b.name}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1A1D22] border border-[#24272E] text-[#8E95A2]">
                          {b.side}
                        </span>
                        {b.experimental && (
                          <span className="text-[9px] font-mono px-1 py-0.5 rounded border border-[#F59E0B]/40 text-[#F59E0B]">
                            EXP
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-[#7C8494] block mt-0.5">
                        Старт: {fmtDate(b.startedAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded border whitespace-nowrap ${
                          b.fresh
                            ? "border-[#10B981]/40 text-[#10B981]"
                            : "border-[#F59E0B]/40 text-[#F59E0B]"
                        }`}
                      >
                        {b.status}
                      </span>
                      {onSelectBot && <ChevronRight className="h-4 w-4 text-[#7C8494]" />}
                    </div>
                  </div>

                  {viewMode === "current" ? (
                    <>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-mono tabular-nums text-lg font-semibold text-[#F3F4F6]">
                          {fmtUsd(b.equity)}
                        </span>
                        <span className={`font-mono tabular-nums text-sm font-semibold ${pnlColor(m.returnPct)}`}>
                          {fmtPct(m.returnPct)}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#24272E] text-[11px]">
                        <div>
                          <span className="text-[#8E95A2] block">Просадка</span>
                          <span className="font-mono tabular-nums text-[#F3F4F6]">
                            {b.maxDrawdownPct === null ? "—" : `${b.maxDrawdownPct.toFixed(2)}%`}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#8E95A2] block">Сделки</span>
                          <span className="font-mono tabular-nums text-[#F3F4F6]">
                            {b.openPositions} / {m.closedTrades}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-[#8E95A2] block">WR / PF</span>
                          <span className="font-mono tabular-nums text-[#F3F4F6]">
                            {m.winRatePct === null ? "—" : `${m.winRatePct.toFixed(0)}%`} / {m.profitFactor === null ? "—" : m.profitFactor.toFixed(2)}
                          </span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#24272E] text-xs">
                      <div>
                        <span className="text-[#8E95A2] block text-[11px]">Архивных циклов</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">{b.archivedCycles}</span>
                      </div>
                      <div>
                        <span className="text-[#8E95A2] block text-[11px]">Сделок в архиве</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">{b.archivedTrades}</span>
                      </div>
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Return Bar Chart */}
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2.5">
          <h2 className="text-[13px] font-semibold">
            {period === "all"
              ? "Сравнение доходности (% от стартовых 10 000 USDT)"
              : `Доходность за ${PERIOD_LABELS[period]} (по закрытым сделкам)`}
          </h2>
          {loading ? (
            <div className="animate-pulse space-y-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-3 bg-[#1A1D22] rounded" />
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {sortedBots.map((b) => {
                const m = getBotMetrics(b, period);
                const ret = m.returnPct ?? 0;
                const width = Math.min(100, (Math.abs(ret) / maxAbsRet) * 100);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => openBot(b.id)}
                    className="w-full grid grid-cols-[120px_1fr_72px] sm:grid-cols-[170px_1fr_90px] items-center gap-2 text-xs text-left hover:bg-[#1A1D22]/40 rounded px-1 py-0.5 transition-colors"
                  >
                    <span className="truncate font-medium">
                      {b.name}
                      {b.experimental && <span className="ml-1 text-[9px] font-mono text-[#F59E0B]">EXP</span>}
                    </span>
                    <div className="h-2 bg-[#1A1D22] rounded overflow-hidden">
                      {m.returnPct !== null && (
                        <div
                          className={`h-full ${ret >= 0 ? "bg-[#10B981]" : "bg-[#F43F5E]"}`}
                          style={{ width: `${Math.max(width, ret !== 0 ? 2 : 0)}%` }}
                        />
                      )}
                    </div>
                    <span className={`text-right font-mono tabular-nums ${m.returnPct === null ? "text-[#8E95A2]" : pnlColor(ret)}`}>
                      {fmtPct(m.returnPct)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Multi-Bot Interactive Equity Curves */}
        <ComparisonEquityChart bots={sortedBots} period={period} />

        {/* Desktop Comparison Table (>= md) */}
        <div className="hidden md:block rounded-lg border border-[#24272E] bg-[#131518] overflow-x-auto">
          <table className="w-full text-xs text-left min-w-[860px]">
            <thead className="border-b border-[#24272E] text-[11px] text-[#8E95A2]">
              <tr>
                <th className="p-3">Бот</th>
                <th className="p-3">Сторона</th>
                <th className="p-3">Статус</th>
                {viewMode === "current" ? (
                  <>
                    <th className="p-3">Капитал</th>
                    <th className="p-3">Доходность</th>
                    <th className="p-3">
                      Макс. просадка
                      <MetricTooltip
                        title="Максимальная просадка"
                        text="Наибольшее падение виртуального счёта от локального максимума в процентах."
                      />
                    </th>
                    <th className="p-3">Сделки (откр/закр)</th>
                    <th className="p-3">Винрейт / PF</th>
                  </>
                ) : (
                  <>
                    <th className="p-3">Архивных циклов</th>
                    <th className="p-3">Сделок в архиве</th>
                  </>
                )}
                <th className="p-3">Старт</th>
                {onSelectBot && <th className="p-3 w-8" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#24272E]/70">
              {sortedBots.map((b) => {
                const m = getBotMetrics(b, period);
                return (
                  <tr
                    key={b.id}
                    onClick={() => openBot(b.id)}
                    className={`${onSelectBot ? "cursor-pointer hover:bg-[#1A1D22]/70" : "hover:bg-[#1A1D22]/40"} transition-colors`}
                  >
                    <td className="p-3 font-semibold">
                      {b.name}
                      {b.experimental && (
                        <span className="ml-1.5 text-[9px] font-mono px-1 py-0.5 rounded border border-[#F59E0B]/40 text-[#F59E0B]">
                          EXP
                        </span>
                      )}
                    </td>
                    <td className="p-3 font-mono text-[11px] text-[#8E95A2]">{b.side}</td>
                    <td className="p-3 whitespace-nowrap">
                      <span
                        className={`inline-block text-[10px] font-mono px-1.5 py-0.5 rounded border whitespace-nowrap ${
                          b.fresh
                            ? "border-[#10B981]/40 text-[#10B981]"
                            : "border-[#F59E0B]/40 text-[#F59E0B]"
                        }`}
                      >
                        {b.status}
                      </span>
                    </td>
                    {viewMode === "current" ? (
                      <>
                        <td className="p-3 font-mono tabular-nums">
                          {fmtUsd(b.equity)}
                          {period !== "all" && m.netProfit !== null && (
                            <div className={`text-[10px] ${pnlColor(m.netProfit)}`}>
                              {PERIOD_LABELS[period]}: {fmtSignedUsd(m.netProfit)}
                            </div>
                          )}
                        </td>
                        <td className={`p-3 font-mono tabular-nums font-semibold ${pnlColor(m.returnPct)}`}>
                          {fmtPct(m.returnPct)}
                        </td>
                        <td className="p-3 font-mono tabular-nums">
                          {b.maxDrawdownPct === null ? "—" : `${b.maxDrawdownPct.toFixed(2)}%`}
                        </td>
                        <td className="p-3 font-mono tabular-nums">
                          {b.openPositions} / {m.closedTrades}
                        </td>
                        <td className="p-3 font-mono tabular-nums">
                          {m.winRatePct === null ? "—" : `${m.winRatePct.toFixed(1)}%`} /{" "}
                          {m.profitFactor === null ? "—" : m.profitFactor.toFixed(2)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="p-3 font-mono tabular-nums">{b.archivedCycles}</td>
                        <td className="p-3 font-mono tabular-nums">{b.archivedTrades}</td>
                      </>
                    )}
                    <td className="p-3 font-mono text-[#8E95A2]">{fmtDate(b.startedAt)}</td>
                    {onSelectBot && (
                      <td className="p-3 text-[#7C8494]">
                        <ChevronRight className="h-4 w-4" />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Buy & Hold 24h context */}
        {data?.buyHold24h && data.buyHold24h.length > 0 && (
          <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2">
            <h2 className="text-[13px] font-semibold">Ориентир Buy & Hold (24ч, спот Binance)</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              {data.buyHold24h.map((t) => (
                <div key={t.symbol} className="rounded border border-[#24272E] bg-[#0C0D0F] p-3 flex items-center justify-between">
                  <span className="font-semibold">{t.symbol.replace("USDT", "")}</span>
                  <span className="font-mono tabular-nums">
                    {fmtUsd(t.price)}{" "}
                    <span className={pnlColor(t.change24hPct)}>{fmtPct(t.change24hPct)}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
