"use client";

import React, { useState } from "react";
import { AlertCircle, BarChart2, ChevronDown, Play, Sliders } from "lucide-react";
import { toast } from "sonner";
import { InteractiveLineChart } from "@/components/ui/InteractiveLineChart";
import { TradeDates } from "../paper/TradeArchive";
import { BacktestSummary, Timeframe } from "@/core/types";
import { DEFAULT_ASSETS } from "@/core/data/market-feed";
import { fmtMoney, fmtSignedUsd, pnlColor } from "@/lib/format";

interface BacktestViewProps {
  initialSymbol?: string;
}

export const BacktestView: React.FC<BacktestViewProps> = ({
  initialSymbol = "BTCUSDT",
}) => {
  const [symbol, setSymbol] = useState(initialSymbol);
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [initialBalance, setInitialBalance] = useState(10000);
  const [riskPerTrade, setRiskPerTrade] = useState(1.5);

  // Advanced strategy controls (collapsed by default for clarity)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [enableShorts, setEnableShorts] = useState(true);
  const [enableAdxFilter, setEnableAdxFilter] = useState(true);
  const [adxThreshold, setAdxThreshold] = useState(20);
  const [enableLiquidityConfirmation, setEnableLiquidityConfirmation] = useState(true);
  const [fillModel, setFillModel] = useState<"PENETRATION" | "CONSERVATIVE_TOUCH">("PENETRATION");
  const [takerFeePercent] = useState(0.05);
  const [slippagePercent] = useState(0.05);
  const [enableHtfGate, setEnableHtfGate] = useState(true);
  const [trailingStopType, setTrailingStopType] = useState<"CHANDELIER_ATR" | "BREAKEVEN_ONLY">(
    "CHANDELIER_ATR"
  );
  const [chandelierMultiplier, setChandelierMultiplier] = useState(2.5);
  const [enableRegimeRisk, setEnableRegimeRisk] = useState(true);

  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<BacktestSummary | null>(null);

  const [completedSettings, setCompletedSettings] = useState("");
  const settings = JSON.stringify([symbol, timeframe, initialBalance, riskPerTrade, enableShorts, enableAdxFilter, adxThreshold,
    enableLiquidityConfirmation, fillModel, enableHtfGate, trailingStopType, chandelierMultiplier, enableRegimeRisk]);
  const settingsChanged = Boolean(summary && completedSettings && completedSettings !== settings);
  const handleRunBacktest = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          timeframe,
          initialBalance,
          riskPerTrade,
          enableShorts,
          enableAdxFilter,
          adxThreshold,
          enableLiquidityConfirmation,
          fillModel,
          takerFeePercent,
          slippagePercent,
          enableHtfGate,
          trailingStopType,
          chandelierMultiplier,
          enableRegimeRisk,
        }),
      });

      const data = await res.json();
      if (data.success && data.summary) {
        setCompletedSettings(settings);
        setSummary(data.summary);
        toast.success(
          `Бэктест завершён: ${data.summary.totalTrades} сделок (${data.summary.longTrades} Long, ${data.summary.shortTrades} Short).`
        );
      } else {
        toast.error(data.error || "Не удалось выполнить бэктест");
      }
    } catch (err: any) {
      toast.error(err.message || "Ошибка запроса бэктеста");
    } finally {
      setLoading(false);
    }
  };

  const configSummary = [
    enableShorts ? "SHORT" : "Long only",
    enableAdxFilter ? `ADX≥${adxThreshold}` : null,
    trailingStopType === "CHANDELIER_ATR" ? `Chandelier ${chandelierMultiplier}×` : "БУ 1.5R",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex-1 bg-[#0C0D0F] overflow-y-auto terminal-panel-scroll min-h-0 w-full max-w-full min-w-0">
      <div className="mx-auto max-w-7xl p-3.5 sm:p-5 lg:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5 w-full min-w-0">
        {/* Standard Carbon Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#24272E] pb-4">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-[#F3F4F6] tracking-tight flex items-center gap-2">
              <BarChart2 className="h-5 w-5 text-[#F59E0B]" />
              Бэктест стратегии терминала
            </h1>
            <p className="text-xs text-[#8E95A2]">
              Симуляция SMC / EMA + ADX (не авто-боты) на исторических свечах Binance с учётом комиссий и проскальзывания.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto shrink-0">
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              aria-label="Торговая пара"
              className="min-h-[44px] sm:min-h-[38px] bg-[#131518] border border-[#24272E] focus:border-[#F59E0B] focus:outline-none text-xs leading-normal font-mono text-[#F3F4F6] rounded-md px-3 py-2"
            >
              {!DEFAULT_ASSETS.some((a) => a.symbol === initialSymbol) && (
                <option value={initialSymbol}>{initialSymbol.replace("USDT", "/USDT")}</option>
              )}
              {DEFAULT_ASSETS.map((asset) => (
                <option key={asset.symbol} value={asset.symbol}>
                  {asset.symbol.replace("USDT", "/USDT")}
                </option>
              ))}
            </select>

            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as Timeframe)}
              aria-label="Таймфрейм"
              className="min-h-[44px] sm:min-h-[38px] bg-[#131518] border border-[#24272E] focus:border-[#F59E0B] focus:outline-none text-xs leading-normal text-[#F3F4F6] rounded-md px-3 py-2"
            >
              <option value="15m">15 минут</option>
              <option value="1h">1 час</option>
              <option value="4h">4 часа</option>
            </select>

            <button
              type="button"
              onClick={handleRunBacktest}
              disabled={loading}
              className="min-h-[44px] sm:min-h-[38px] col-span-2 sm:col-span-1 flex items-center justify-center gap-2 bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F] font-semibold text-xs px-4 rounded-md transition-colors disabled:opacity-50 active:scale-[0.98]"
            >
              {loading ? (
                <div className="h-3.5 w-3.5 border-2 border-[#0C0D0F] border-t-transparent rounded-full animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-[#0C0D0F]" />
              )}
              <span>{loading ? "Симуляция..." : "Запустить бэктест"}</span>
            </button>
          </div>
        </div>

        {/* Collapsible Advanced Strategy Parameters */}
        <div className="rounded-lg border border-[#24272E] bg-[#131518] px-3.5 py-2.5">
          <button
            type="button"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((prev) => !prev)}
            className="w-full min-h-[36px] flex items-center justify-between gap-2 text-xs text-[#8E95A2] hover:text-[#F3F4F6] transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              <Sliders className="h-3.5 w-3.5 text-[#F59E0B]" />
              <span>Расширенные параметры стратегии</span>
              <span className="hidden sm:inline font-mono text-[11px] text-[#7C8494]">
                ({configSummary} · ${fmtMoney(initialBalance, 0)} · {riskPerTrade}%)
              </span>
            </span>
            <ChevronDown
              className={`h-4 w-4 transition-transform shrink-0 ${showAdvanced ? "rotate-180" : ""}`}
            />
          </button>

          {showAdvanced && (
            <div className="mt-3 pt-3 border-t border-[#24272E] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="bt-balance" className="text-[#8E95A2] shrink-0">Капитал ($):</label>
                <input
                  id="bt-balance"
                  type="number"
                  min={100}
                  step={1000}
                  value={initialBalance}
                  onChange={(e) => setInitialBalance(Math.max(100, Number(e.target.value) || 10000))}
                  className="w-28 min-h-[38px] sm:min-h-[32px] bg-[#0C0D0F] border border-[#24272E] rounded px-2.5 py-1 font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B]"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <label htmlFor="bt-risk" className="text-[#8E95A2] shrink-0">Риск на сделку (%):</label>
                <input
                  id="bt-risk"
                  type="number"
                  min={0.25}
                  max={5}
                  step={0.25}
                  value={riskPerTrade}
                  onChange={(e) => setRiskPerTrade(Math.max(0.25, Math.min(5, Number(e.target.value) || 1.5)))}
                  className="w-20 min-h-[38px] sm:min-h-[32px] bg-[#0C0D0F] border border-[#24272E] rounded px-2.5 py-1 font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B]"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8E95A2] shrink-0">Исполнение:</span>
                <select
                  value={fillModel}
                  onChange={(e) => setFillModel(e.target.value as any)}
                  className="min-h-[38px] sm:min-h-[32px] bg-[#0C0D0F] border border-[#24272E] text-xs text-[#F3F4F6] rounded px-2 py-1 focus:outline-none focus:border-[#F59E0B]"
                >
                  <option value="PENETRATION">Пробитие</option>
                  <option value="CONSERVATIVE_TOUCH">Касание</option>
                </select>
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-[#E5E7EB]">
                <input
                  type="checkbox"
                  checked={enableShorts}
                  onChange={(e) => setEnableShorts(e.target.checked)}
                  className="rounded border-[#323640] accent-[#F59E0B] bg-[#131518]"
                />
                <span>Разрешить сделки SHORT</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-[#E5E7EB]">
                <input
                  type="checkbox"
                  checked={enableLiquidityConfirmation}
                  onChange={(e) => setEnableLiquidityConfirmation(e.target.checked)}
                  className="rounded border-[#323640] accent-[#F59E0B] bg-[#131518]"
                />
                <span>Подтверждение снятия ликвидности</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-[#E5E7EB]">
                <input
                  type="checkbox"
                  checked={enableHtfGate}
                  onChange={(e) => setEnableHtfGate(e.target.checked)}
                  className="rounded border-[#323640] accent-[#F59E0B] bg-[#131518]"
                />
                <span>Фильтр 4H EMA200 (без заглядывания)</span>
              </label>

              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 cursor-pointer text-[#E5E7EB]">
                  <input
                    type="checkbox"
                    checked={enableAdxFilter}
                    onChange={(e) => setEnableAdxFilter(e.target.checked)}
                    className="rounded border-[#323640] accent-[#F59E0B] bg-[#131518]"
                  />
                  <span>Фильтр ADX</span>
                </label>
                {enableAdxFilter && (
                  <input
                    type="number"
                    value={adxThreshold}
                    onChange={(e) => setAdxThreshold(Number(e.target.value))}
                    className="w-16 min-h-[34px] sm:min-h-[28px] bg-[#0C0D0F] border border-[#24272E] rounded px-2 py-1 font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B]"
                  />
                )}
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-[#E5E7EB]">
                <input
                  type="checkbox"
                  checked={enableRegimeRisk}
                  onChange={(e) => setEnableRegimeRisk(e.target.checked)}
                  className="rounded border-[#323640] accent-[#F59E0B] bg-[#131518]"
                />
                <span>Риск по режиму (1.5% / 0.75%)</span>
              </label>

              <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-3 pt-2 border-t border-[#24272E]/70 flex-wrap">
                <span className="text-[#8E95A2]">Трейлинг-стоп:</span>
                <select
                  value={trailingStopType}
                  onChange={(e) => setTrailingStopType(e.target.value as any)}
                  className="min-h-[38px] sm:min-h-[32px] bg-[#0C0D0F] border border-[#24272E] text-xs text-[#F3F4F6] rounded px-2.5 py-1 focus:outline-none focus:border-[#F59E0B]"
                >
                  <option value="CHANDELIER_ATR">Chandelier ATR</option>
                  <option value="BREAKEVEN_ONLY">Безубыток 1.5R</option>
                </select>
                {trailingStopType === "CHANDELIER_ATR" && (
                  <div className="flex items-center gap-2">
                    <span className="text-[#8E95A2]">Множитель ATR:</span>
                    <input
                      type="number"
                      step="0.1"
                      value={chandelierMultiplier}
                      onChange={(e) => setChandelierMultiplier(Number(e.target.value))}
                      className="w-16 min-h-[38px] sm:min-h-[32px] bg-[#0C0D0F] border border-[#24272E] rounded px-2 py-1 font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B]"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

      {/* Main Content */}
      <div className="space-y-5 w-full max-w-full min-w-0">
        {loading && !summary ? (
          <div role="status" className="space-y-3 animate-pulse">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-20 rounded-lg border border-[#24272E] bg-[#131518]" />
              ))}
            </div>
            <div className="h-56 rounded-lg border border-[#24272E] bg-[#131518]" />
          </div>
        ) : !summary ? (
          <div className="border border-dashed border-[#24272E] bg-[#131518]/50 rounded-lg p-12 text-center space-y-2.5">
            <BarChart2 className="h-8 w-8 text-[#7C8494] mx-auto" />
            <h2 className="text-sm font-semibold text-[#F3F4F6]">Бэктест ещё не запущен</h2>
            <p className="text-xs text-[#8E95A2] max-w-md mx-auto leading-relaxed">
              Выберите пару и таймфрейм выше, затем нажмите «Запустить бэктест», чтобы проверить стратегию на истории.
            </p>
          </div>
        ) : (
          <>
            {settingsChanged && (
              <div className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#F59E0B]">
                <span>Параметры изменены. Ниже показан предыдущий расчёт — запустите заново для обновления.</span>
                <button
                  type="button"
                  onClick={handleRunBacktest}
                  disabled={loading}
                  className="min-h-[34px] px-3 rounded bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F] font-semibold shrink-0 disabled:opacity-50"
                >
                  Пересчитать
                </button>
              </div>
            )}
            <p className="text-xs text-[#CBD5E1]">{summary.asset} · {timeframe} · {summary.periodStart} — {summary.periodEnd} UTC · Даты сделок по местному времени</p>
            {(summary.smallSampleWarning || summary.totalTrades < 15) && (
              <div className="bg-[#F59E0B]/10 border border-[#F59E0B]/30 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-[#FBBF24]">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#F59E0B]" />
                <p className="leading-relaxed">
                  <strong>Малая выборка ({summary.totalTrades} сделок).</strong> Для устойчивой оценки требуется больший период или число сделок.
                </p>
              </div>
            )}

            {/* KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
                <span className="text-[11px] text-[#8E95A2] block">Винрейт</span>
                <span className="text-lg font-mono tabular-nums font-semibold text-[#F3F4F6] mt-1 block">
                  {summary.totalTrades ? summary.winRatePercent+"%" : "—"}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#5F6673]">
                  {summary.winningTrades}W / {summary.losingTrades}L
                </span>
              </div>

              <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
                <span className="text-[11px] text-[#8E95A2] block">Лонг / Шорт</span>
                <span className="text-xs font-mono tabular-nums text-[#F3F4F6] mt-1.5 block">
                  L {summary.longTrades} ({summary.longTrades ? summary.longWinRatePercent+"%" : "—"})
                </span>
                <span className="text-xs font-mono tabular-nums text-[#8E95A2] block">
                  S {summary.shortTrades} ({summary.shortTrades ? summary.shortWinRatePercent+"%" : "—"})
                </span>
              </div>

              <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
                <span className="text-[11px] text-[#8E95A2] block">Профит-фактор</span>
                <span
                  className={`text-lg font-mono tabular-nums font-semibold mt-1 block ${
                    summary.profitFactor >= 1.5
                      ? "text-[#10B981]"
                      : summary.profitFactor >= 1.0
                      ? "text-[#F59E0B]"
                      : "text-[#F43F5E]"
                  }`}
                >
                  {summary.grossLossDollar ? summary.profitFactor : summary.grossProfitDollar ? "∞" : "—"}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#5F6673]">
                  +${summary.grossProfitDollar} / -${summary.grossLossDollar}
                </span>
              </div>

              <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
                <span className="text-[11px] text-[#8E95A2] block">Чистая прибыль</span>
                <span
                  className={`text-lg font-mono tabular-nums font-semibold mt-1 block ${
                    summary.netProfitDollar >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                  }`}
                >
                  {summary.netProfitDollar >= 0 ? "+" : ""}$
                  {summary.netProfitDollar.toLocaleString()}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#5F6673]">
                  {summary.netProfitPercent}%
                </span>
              </div>

              <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
                <span className="text-[11px] text-[#8E95A2] block">Матожидание</span>
                <span
                  className={`text-lg font-mono tabular-nums font-semibold mt-1 block ${
                    summary.expectancyDollar >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                  }`}
                >
                  {summary.expectancyDollar >= 0 ? "+" : ""}${summary.expectancyDollar}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#5F6673]">
                  {summary.expectancyR}R / сделка
                </span>
              </div>

              <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
                <span className="text-[11px] text-[#8E95A2] block">Макс. просадка</span>
                <span className="text-lg font-mono tabular-nums font-semibold text-[#F43F5E] mt-1 block">
                  -{summary.maxDrawdownPercent}%
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#5F6673]">
                  Sharpe {summary.sharpeRatio}
                </span>
              </div>
            </div>

            {/* Interactive Equity Curve */}
            <div className="bg-[#131518] p-4 rounded-lg border border-[#24272E] space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-[13px] font-semibold text-[#F3F4F6]">
                  Кривая капитала
                </h3>
                <span className={`text-xs font-mono tabular-nums font-semibold ${pnlColor(summary.netProfitDollar)}`}>
                  Итого ${fmtMoney(summary.finalBalance)} ({fmtSignedUsd(summary.netProfitDollar)})
                </span>
              </div>

              <InteractiveLineChart
                series={[
                  {
                    id: "bt-equity",
                    name: summary.asset,
                    color: summary.netProfitDollar >= 0 ? "#10B981" : "#F43F5E",
                    points: summary.equityCurve.map((pt, idx) => ({
                      t: pt.timestamp ?? idx,
                      v: pt.equity,
                    })),
                  },
                ]}
                height={220}
                baseline={initialBalance}
                baselineLabel={`$${fmtMoney(initialBalance, 0)}`}
                formatValue={(v) => `$${fmtMoney(v, 0)}`}
                showArea
                ariaLabel={`Кривая капитала бэктеста ${summary.asset}`}
                emptyText="Недостаточно точек для кривой капитала."
              />
            </div>

            {/* Trade Log */}
            <div className="bg-[#131518] rounded-lg border border-[#24272E] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#24272E] flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-[13px] font-semibold text-[#F3F4F6]">
                  Журнал сделок ({summary.trades.length}) · {summary.asset}
                </h3>
                <span className="text-[11px] font-mono text-[#5F6673]">
                  Комиссия {takerFeePercent}% · Слиппедж {slippagePercent}%
                </span>
              </div>

              {/* Mobile Cards (< md) */}
              <div className="md:hidden space-y-2 p-3">
                {summary.trades.map((t) => {
                  const isWin = t.result === "WIN";
                  return (
                    <div
                      key={t.id}
                      className="bg-[#0C0D0F] border border-[#24272E] rounded-lg p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#F3F4F6]">{t.asset}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                              t.type === "LONG"
                                ? "bg-[#10B981]/12 text-[#10B981]"
                                : "bg-[#F43F5E]/12 text-[#F43F5E]"
                            }`}
                          >
                            {t.type}
                          </span>
                        </div>
                        <span
                          className={`font-mono tabular-nums font-semibold text-xs ${
                            isWin ? "text-[#10B981]" : "text-[#F43F5E]"
                          }`}
                        >
                          {t.pnlDollar >= 0 ? "+" : ""}${t.pnlDollar} ({t.rMultiple}R)
                        </span>
                      </div>
                      <TradeDates start={t.entryTimestamp} end={t.exitTimestamp}/>
                      <div className="flex items-center justify-between text-xs text-[#8E95A2]">
                        <span className="font-mono tabular-nums">
                          ${t.entryPrice.toLocaleString()} → ${t.exitPrice.toLocaleString()}
                        </span>
                        <span>{((t.exitTimestamp-t.entryTimestamp)/3600000).toLocaleString("ru-RU")} ч</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table (>= md) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead className="text-[#8E95A2] border-b border-[#24272E]">
                    <tr>
                      <th className="p-3 font-medium">Актив</th>
                      <th className="p-3 font-medium">Тип</th>
                      <th className="p-3 font-medium">Исход</th>
                      <th className="p-3 font-medium">Вход</th>
                      <th className="p-3 font-medium">Выход</th>
                      <th className="p-3 font-medium">PnL</th>
                      <th className="p-3 font-medium">R</th>
                      <th className="p-3 font-medium">Причина</th>
                      <th className="p-3 font-medium text-right">Время</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#24272E]/70 font-mono tabular-nums text-[#F3F4F6]">
                    {summary.trades.map((t) => (
                      <tr key={t.id} className="hover:bg-[#1A1D22]/60 transition-colors">
                        <td className="p-3 font-sans font-semibold">{t.asset}<TradeDates start={t.entryTimestamp} end={t.exitTimestamp}/></td>
                        <td className="p-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              t.type === "LONG"
                                ? "bg-[#10B981]/12 text-[#10B981]"
                                : "bg-[#F43F5E]/12 text-[#F43F5E]"
                            }`}
                          >
                            {t.type}
                          </span>
                        </td>
                        <td className="p-3 font-sans text-[#8E95A2]">
                          {t.result === "WIN" ? "Прибыль" : t.result === "LOSS" ? "Убыток" : "Отменена"}
                        </td>
                        <td className="p-3">${t.entryPrice.toLocaleString()}</td>
                        <td className="p-3">${t.exitPrice.toLocaleString()}</td>
                        <td
                          className={`p-3 font-semibold ${
                            t.pnlDollar >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                          }`}
                        >
                          {t.pnlDollar >= 0 ? "+" : ""}${t.pnlDollar}
                        </td>
                        <td className="p-3 text-[#F59E0B]">{t.rMultiple}R</td>
                        <td className="p-3 font-sans text-[#8E95A2]">
                          {t.exitReason === "STOP_LOSS"
                            ? "Стоп-лосс"
                            : t.exitReason?.startsWith("TP")
                            ? `Тейк-профит (${t.exitReason})`
                            : t.exitReason === "TRAILING_STOP"
                            ? "Трейлинг-стоп"
                            : t.exitReason === "TIMED_OUT"
                            ? "Таймаут"
                            : t.exitReason}
                        </td>
                        <td className="p-3 text-[#8E95A2] text-right">{((t.exitTimestamp-t.entryTimestamp)/3600000).toLocaleString("ru-RU")} ч</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
      </div>
    </div>
  );
};
