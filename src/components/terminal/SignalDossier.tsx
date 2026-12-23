"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { calculatePositionSize } from "@/core/risk/position-sizer";
import { TradingSignal } from "@/core/types";
import { PositionCalculatorModal } from "./PositionCalculatorModal";

interface SignalDossierProps {
  signal: TradingSignal | null;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  onDeployPaperTrade: (riskPct: number, orderType: "MARKET" | "LIMIT") => void;
  isMobileSheet?: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

const RISK_OPTIONS = [0.5, 1, 2] as const;

import { formatQuote as formatUsd } from "@/lib/quote";

function translateTrend(trend: string): { label: string; color: string } {
  if (trend === "BULLISH") return { label: "Вверх", color: "text-[#10B981]" };
  if (trend === "BEARISH") return { label: "Вниз", color: "text-[#F43F5E]" };
  return { label: "Флэт", color: "text-[#8E95A2]" };
}

export const SignalDossier: React.FC<SignalDossierProps> = ({
  signal,
  loading,
  error,
  onRetry,
  onDeployPaperTrade,
}) => {
  const [showCalculator, setShowCalculator] = useState(false);
  const [selectedRisk, setSelectedRisk] = useState<number>(1);
  const [activeTab, setActiveTab] = useState<"targets" | "indicators" | "ai">("targets");

  const sizing = useMemo(() => {
    if (!signal || !["BUY","SHORT"].includes(signal.stance) || signal.stopLoss <= 0 || signal.currentPrice <= 0) return null;
    const entry = signal.currentPrice;
    if (entry === signal.stopLoss) return null;
    return calculatePositionSize(10000, selectedRisk, entry, signal.stopLoss);
  }, [signal, selectedRisk]);

  if (loading) {
    return (
      <aside className="w-full lg:w-[340px] shrink-0 bg-[#131518] lg:border-l border-[#24272E] p-6 flex flex-col items-center justify-center gap-3 h-full">
        <div className="h-6 w-6 border-2 border-[#F59E0B] border-t-transparent rounded-full animate-spin" />
        <div className="text-center">
          <p className="text-xs font-medium text-[#F3F4F6]">Расчёт сигнала...</p>
          <p className="text-[11px] text-[#8E95A2] mt-1">
            Анализ тренда, волатильности и уровней
          </p>
        </div>
      </aside>
    );
  }

  if (error && !signal) {
    return (
      <aside className="w-full lg:w-[340px] shrink-0 bg-[#131518] lg:border-l border-[#24272E] p-6 flex flex-col items-center justify-center gap-3 h-full text-center">
        <div className="p-2.5 rounded-md bg-[#F59E0B]/10 border border-[#F59E0B]/25">
          <AlertTriangle className="h-5 w-5 text-[#F59E0B]" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-[#F3F4F6]">Нет расчёта сигнала</p>
          <p className="text-xs text-[#8E95A2] max-w-xs leading-relaxed">{error}</p>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-1 px-3.5 py-1.5 bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F] text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Повторить</span>
          </button>
        )}
      </aside>
    );
  }

  if (!signal) {
    return (
      <aside className="w-full lg:w-[340px] shrink-0 bg-[#131518] lg:border-l border-[#24272E] p-6 flex flex-col items-center justify-center h-full text-center">
        <p className="text-xs text-[#8E95A2]">Выберите пару из списка слева</p>
      </aside>
    );
  }

  const isShort = signal.stance === "SHORT";
  const isBuy = signal.stance === "BUY";
  const isActionable = isBuy || isShort;
  const isModelD = signal.id.includes("model_d");

  const visibleTab = !isActionable && activeTab === "targets" ? "indicators" : activeTab;
  const stanceLabel = isBuy ? "LONG" : isShort ? "SHORT" : signal.stance;
  const stanceBadgeClass = isBuy
    ? "bg-[#10B981]/12 text-[#10B981] border-[#10B981]/30"
    : isShort
    ? "bg-[#F43F5E]/12 text-[#F43F5E] border-[#F43F5E]/30"
    : "bg-[#1A1D22] text-[#8E95A2] border-[#24272E]";

  const rrRatio = Math.max(0, Number(signal.riskRewardRatio) || 0);
  const rewardWidthPct = rrRatio > 0 ? Math.min(82, Math.max(25, (rrRatio / (1 + rrRatio)) * 100)) : 50;
  const riskWidthPct = 100 - rewardWidthPct;

  const trend1h = translateTrend(signal.marketStructure.trendLTF);
  const trend4h = translateTrend(signal.marketStructure.trendHTF);

  const tp1 = signal.takeProfitTargets?.[0];
  const tp2 = signal.takeProfitTargets?.[1];
  const baseAsset = signal.asset.replace("USDT", "");

  return (
    <aside className="w-full lg:w-[340px] shrink-0 bg-[#131518] lg:border-l border-[#24272E] flex flex-col h-full overflow-y-auto terminal-panel-scroll pb-[max(1rem,env(safe-area-inset-bottom))] lg:pb-0">
      {/* Header */}
      <div className="h-11 px-4 border-b border-[#24272E] flex items-center justify-between shrink-0">
        <span className="text-[13px] font-semibold text-[#F3F4F6] tracking-tight">
          {baseAsset} · Сетап и риск
        </span>
        <span
          className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border tracking-wide ${stanceBadgeClass}`}
        >
          {stanceLabel}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] px-4 pt-2 text-[#AEB6C3]">
        <span>Расчёт 1ч / 4ч · {new Date(signal.timestamp).toLocaleString("ru-RU")}</span>
        {onRetry && <button type="button" className="text-amber-400 py-1" onClick={onRetry}>Обновить</button>}
      </div>
      <div className="px-4 py-3.5 border-b border-[#24272E] shrink-0">
        {isActionable ? (
          <div className="space-y-2.5">
            <div className="flex items-end justify-between gap-2">
              <div className="font-mono tabular-nums text-[28px] leading-none font-bold tracking-tight">
                <span className={isShort ? "text-[#F43F5E]" : "text-[#F59E0B]"}>
                  +{rrRatio.toFixed(1)}
                </span>
                <span className="text-[#F3F4F6]">R</span>
              </div>
              <div className="text-right text-[11px] leading-snug">
                <div className="text-[#8E95A2]">
                  Оценка{" "}
                  <span className="font-mono tabular-nums text-[#F3F4F6] font-semibold">
                    {signal.confidenceScore}/100
                  </span>
                </div>
                <div className="text-[#8E95A2]">
                  1ч <span className={trend1h.color}>{trend1h.label}</span> · 4ч{" "}
                  <span className={trend4h.color}>{trend4h.label}</span>
                </div>
              </div>
            </div>

            {/* Minimal horizontal Risk vs Reward bar */}
            <div className="h-1.5 w-full rounded-full overflow-hidden flex gap-0.5 bg-[#0C0D0F]">
              <div
                className="h-full bg-[#F43F5E] rounded-l-full"
                style={{ width: `${riskWidthPct}%` }}
                title="Риск (1R)"
              />
              <div
                className="h-full bg-[#10B981] rounded-r-full"
                style={{ width: `${rewardWidthPct}%` }}
                title={`Потенциал (+${rrRatio.toFixed(1)}R)`}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#F3F4F6]">
                Нет точки входа
              </span>
              <span className="text-[11px] text-[#8E95A2]">
                1ч <span className={trend1h.color}>{trend1h.label}</span> · 4ч{" "}
                <span className={trend4h.color}>{trend4h.label}</span>
              </span>
            </div>
            <p className="text-xs text-[#8E95A2] leading-relaxed">
              {signal.invalidationConditions?.[0]?.includes("4H Trend Gate")
                ? "Тренд на 4-часовом графике не подтверждает вход. Бот ждёт совпадения направления на 1ч и 4ч."
                : signal.invalidationConditions?.[0] ||
                "Рынок находится в фазе ожидания без подтверждённого сетапа."}
            </p>
          </div>
        )}
      </div>

      {isActionable && <>
      <div className="px-4 divide-y divide-[#24272E]/80 text-xs shrink-0 border-b border-[#24272E]">
        <div className="py-2.5 flex items-center justify-between gap-2">
          <span className="text-[#8E95A2]">Вход</span>
          <span className="font-mono tabular-nums font-medium text-[#F3F4F6]">
            {formatUsd(signal.entryRange.ideal)}
          </span>
        </div>
        <div className="py-2.5 flex items-center justify-between gap-2">
          <span className="text-[#8E95A2]">Стоп-лосс</span>
          <span className="font-mono tabular-nums font-medium text-[#F43F5E]">
            {formatUsd(signal.stopLoss)}{" "}
            {signal.stopLossPercentage > 0 && (
              <span className="text-[#8E95A2]">(-{signal.stopLossPercentage}%)</span>
            )}
          </span>
        </div>
        <div className="py-2.5 flex items-center justify-between gap-2">
          <span className="text-[#8E95A2]">{isModelD ? "Рубежи" : "Цели"}</span>
          <span className="font-mono tabular-nums font-medium text-[#10B981] truncate">
            {tp1 ? formatUsd(tp1.price) : "—"}
            {tp2 ? ` / ${formatUsd(tp2.price)}` : ""}
          </span>
        </div>
      </div>

      {/* Inline 1-Click Risk Selector & CTA */}
      <div className="px-4 py-3.5 border-b border-[#24272E] space-y-3 shrink-0">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#8E95A2]">Риск для $10 000</span>
            {sizing && (
              <span className="font-mono tabular-nums text-[11px] text-[#8E95A2]">
                −${sizing.riskDollarAmount} · {sizing.positionUnits} {baseAsset}
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {RISK_OPTIONS.map((pct) => {
              const isActive = selectedRisk === pct;
              return (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setSelectedRisk(pct)}
                  className={`min-h-[44px] lg:min-h-[34px] rounded-md font-mono tabular-nums text-xs border transition-colors active:scale-[0.98] ${
                    isActive
                      ? "bg-[#F59E0B]/12 border-[#F59E0B] text-[#F59E0B] font-semibold"
                      : "bg-[#0C0D0F] border-[#24272E] text-[#8E95A2] hover:text-[#F3F4F6] hover:border-[#323640]"
                  }`}
                >
                  {pct}%
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          disabled={!isActionable || !sizing}
          onClick={() => onDeployPaperTrade(selectedRisk, "MARKET")}
          className={`w-full min-h-[44px] rounded-md text-[13px] font-semibold transition-all active:scale-[0.98] ${
            isBuy
              ? "bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F]"
              : isShort
              ? "bg-[#F43F5E] hover:bg-[#FB7185] text-white"
              : "bg-[#1A1D22] text-[#5F6673] border border-[#24272E] cursor-not-allowed active:scale-100"
          }`}
        >
          {isBuy
            ? "Открыть демо-лонг"
            : isShort
            ? "Открыть демо-шорт"
            : "Ожидание сигнала"}
        </button>

        {isActionable && (
          <button
            type="button"
            onClick={() => setShowCalculator(true)}
            className="w-full text-center text-[11px] text-[#8E95A2] hover:text-[#F59E0B] transition-colors"
          >
            Лимитный ордер и калькулятор →
          </button>
        )}
      </div>

      </>}
      {/* Detail Tabs */}
      <div className="flex border-b border-[#24272E] shrink-0 px-2">
        {(
          [
            {
              id: "targets",
              label: isModelD
                ? `Рубежи (${signal.takeProfitTargets.length})`
                : `Цели (${signal.takeProfitTargets.length})`,
            },
            { id: "indicators", label: "Индикаторы" },
            { id: "ai", label: "AI-разбор" },
          ] as const
        ).map(({ id, label }) => {
          if (!isActionable && id === "targets") return null;
          const isActive = visibleTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex-1 py-2.5 text-xs border-b-2 transition-colors whitespace-nowrap ${
                isActive
                  ? "border-[#F59E0B] text-[#F3F4F6] font-medium"
                  : "border-transparent text-[#8E95A2] hover:text-[#F3F4F6]"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Scrollable Tab Content */}
      <div className="shrink-0 px-4 py-3 text-xs">
        {visibleTab === "targets" && (
          <div className="space-y-3">
            {isModelD && (
              <p className="text-[11px] text-[#8E95A2] leading-relaxed border-l-2 border-[#F59E0B] pl-2.5">
                Рубежи +3R и +6R — ориентиры тренда. Выход выполняется по структурному трейлинг-стопу.
              </p>
            )}
            <div className="divide-y divide-[#24272E]/70">
              {signal.takeProfitTargets.map((tp) => (
                <div key={tp.level} className="py-2.5 first:pt-0 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8E95A2]">
                      {isModelD ? `Рубеж +${tp.rewardRisk}R` : `Цель ${tp.level}`}
                    </span>
                    <div className="font-mono tabular-nums flex items-center gap-2">
                      <span className="text-[#F3F4F6] font-medium">{formatUsd(tp.price)}</span>
                      <span className="text-[#10B981]">+{tp.percentage}%</span>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#5F6673] leading-snug">
                    {tp.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {visibleTab === "indicators" && (
          <div className="space-y-4">
            <div className="divide-y divide-[#24272E]/70">
              <div className="py-2 first:pt-0 flex items-center justify-between">
                <span className="text-[#8E95A2]">ADX (14) — сила тренда</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    signal.technicalSummary.adx14 >= 20
                      ? "text-[#10B981]"
                      : "text-[#F59E0B]"
                  }`}
                >
                  {signal.technicalSummary.adx14}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between">
                <span className="text-[#8E95A2]">RSI (14)</span>
                <span className="font-mono tabular-nums font-semibold text-[#F3F4F6]">
                  {signal.technicalSummary.rsi14}
                </span>
              </div>
              {signal.technicalSummary.ema200 > 0 && (
                <div className="py-2 flex items-center justify-between">
                  <span className="text-[#8E95A2]">EMA 200 (1ч)</span>
                  <span className="font-mono tabular-nums font-medium text-[#F3F4F6]">
                    {formatUsd(signal.technicalSummary.ema200)}
                  </span>
                </div>
              )}
              {signal.marketStructure.liquiditySweep && (
                <div className="py-2 flex items-center justify-between gap-2">
                  <span className="text-[#8E95A2]">Ликвидность</span>
                  <span className="font-mono text-[11px] text-[#F59E0B] truncate">
                    {signal.marketStructure.liquiditySweep.type.replace(/_/g, " ")}
                  </span>
                </div>
              )}
            </div>

            {isActionable && signal.invalidationConditions.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-[#24272E]">
                <div className="text-[11px] font-medium text-[#8E95A2]">
                  Условия отмены
                </div>
                <ul className="space-y-1.5">
                  {signal.invalidationConditions.map((cond, idx) => (
                    <li
                      key={idx}
                      className="text-[11px] text-[#CBD5E1] leading-relaxed flex items-start gap-2"
                    >
                      <span className="text-[#F43F5E] mt-0.5 shrink-0">•</span>
                      <span>{cond}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {visibleTab === "ai" && (
          <div className="space-y-3.5 leading-relaxed">
            {signal.aiExplanation ? (
              <>
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-[#F59E0B] block">
                    Главный вывод
                  </span>
                  <p className="text-[#E5E7EB]">{signal.aiExplanation.thesis}</p>
                </div>
                <div className="space-y-1 pt-2.5 border-t border-[#24272E]/70">
                  <span className="text-[11px] font-medium text-[#8E95A2] block">
                    {isActionable ? "Почему сформирован сетап" : "Почему нет входа"}
                  </span>
                  <p className="text-[#CBD5E1]">{signal.aiExplanation.whySetupExists}</p>
                </div>
                <div className="space-y-1 pt-2.5 border-t border-[#24272E]/70">
                  <span className="text-[11px] font-medium text-[#8E95A2] block">
                    План действий
                  </span>
                  <p className="text-[#CBD5E1]">{signal.aiExplanation.executionPlan}</p>
                </div>
              </>
            ) : (
              <p className="text-[#8E95A2] py-4 text-center">
                Разбор формируется на основе текущих метрик.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Full Position Calculator Modal */}
      <PositionCalculatorModal
        key={signal.id + selectedRisk}
        initialRisk={selectedRisk}
        signal={signal}
        isOpen={showCalculator && isActionable}
        onClose={() => setShowCalculator(false)}
        onDeploy={onDeployPaperTrade}
      />
    </aside>
  );
};
