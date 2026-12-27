"use client";

import React, { useEffect, useId, useState } from "react";
import { Check, X } from "lucide-react";
import { calculatePositionSize } from "@/core/risk/position-sizer";
import { TradingSignal } from "@/core/types";
import { fmtMoney } from "@/lib/format";
import { formatQuote } from "@/lib/quote";

interface PositionCalculatorModalProps {
  signal: TradingSignal;
  initialDeposit?: number;
  initialRisk?: number;
  isOpen: boolean;
  onClose: () => void;
  onDeploy: (riskPct: number, orderType: "MARKET" | "LIMIT") => Promise<boolean> | void;
}

export const PositionCalculatorModal: React.FC<PositionCalculatorModalProps> = ({
  signal,
  initialDeposit = 10000,
  initialRisk = 1,
  isOpen,
  onClose,
  onDeploy,
}) => {
  const titleId = useId();
  const depositId = useId();
  const riskId = useId();
  const [deposit, setDeposit] = useState(String(Math.round(initialDeposit)));
  const [riskPercentage, setRiskPercentage] = useState<number>(initialRisk);
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT">("LIMIT");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const equity = Number(deposit);
  const isShort = signal.stance === "SHORT" || signal.type === "SHORT";
  const entryPrice = orderType === "MARKET" ? signal.currentPrice : signal.entryRange.ideal;
  const valid =
    equity >= 100 &&
    Number.isFinite(equity) &&
    entryPrice > 0 &&
    signal.stopLoss > 0 &&
    (isShort ? entryPrice < signal.stopLoss : entryPrice > signal.stopLoss);
  const sizing = valid ? calculatePositionSize(equity, riskPercentage, entryPrice, signal.stopLoss) : null;

  const handleDeploy = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onDeploy(riskPercentage, orderType);
      if (ok !== false) {
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="bg-[#131518] border border-[#323640] border-b-0 sm:border-b rounded-t-2xl sm:rounded-lg w-full max-w-md max-h-[88dvh] shadow-2xl overflow-y-auto terminal-panel-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[#24272E] flex items-center justify-between sticky top-0 bg-[#131518] z-10">
          <div>
            <h3 id={titleId} className="text-sm font-semibold text-[#F3F4F6]">
              Калькулятор позиции · {signal.asset.replace("USDT", "/USDT")}
            </h3>
            <p className="text-xs text-[#8E95A2] mt-0.5">
              {isShort ? "Сценарий продажи (SHORT)" : "Сценарий покупки (LONG)"}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Закрыть калькулятор"
            className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] flex items-center justify-center rounded-md text-[#8E95A2] hover:text-[#F3F4F6] hover:bg-[#1A1D22] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <span className="text-xs text-[#8E95A2] block">Тип ордера</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={orderType === "MARKET"}
                onClick={() => setOrderType("MARKET")}
                className={`min-h-[44px] sm:min-h-[38px] py-2 px-2.5 rounded-md text-xs font-medium border transition-colors active:scale-[0.98] ${
                  orderType === "MARKET"
                    ? "bg-[#F59E0B]/15 border-[#F59E0B] text-[#F59E0B]"
                    : "bg-[#0C0D0F] border-[#24272E] text-[#8E95A2] hover:text-[#F3F4F6]"
                }`}
              >
                По рынку{" "}
                <span className="font-mono tabular-nums block sm:inline">
                  {formatQuote(signal.currentPrice)}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={orderType === "LIMIT"}
                onClick={() => setOrderType("LIMIT")}
                className={`min-h-[44px] sm:min-h-[38px] py-2 px-2.5 rounded-md text-xs font-medium border transition-colors active:scale-[0.98] ${
                  orderType === "LIMIT"
                    ? "bg-[#F59E0B]/15 border-[#F59E0B] text-[#F59E0B]"
                    : "bg-[#0C0D0F] border-[#24272E] text-[#8E95A2] hover:text-[#F3F4F6]"
                }`}
              >
                Лимитный{" "}
                <span className="font-mono tabular-nums block sm:inline">
                  {formatQuote(signal.entryRange.ideal)}
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor={depositId} className="text-xs text-[#8E95A2] block">
                Депозит ($)
              </label>
              <input
                id={depositId}
                type="number"
                inputMode="decimal"
                value={deposit}
                min={100}
                onChange={(e) => setDeposit(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0C0D0F] border border-[#24272E] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B]"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={riskId} className="text-xs text-[#8E95A2] block">
                Риск на сделку
              </label>
              <select
                id={riskId}
                value={riskPercentage}
                onChange={(e) => setRiskPercentage(Number(e.target.value))}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0C0D0F] border border-[#24272E] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B]"
              >
                <option value={0.5}>0,5% — низкий</option>
                <option value={1.0}>1,0% — базовый</option>
                <option value={1.5}>1,5% — повышенный</option>
                <option value={2.0}>2,0% — максимум</option>
              </select>
            </div>
          </div>

          {sizing ? (
            <div className="divide-y divide-[#24272E]/80 border-t border-b border-[#24272E] text-xs">
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[#8E95A2]">Потери при стопе</span>
                <span className="font-mono tabular-nums text-[#F43F5E] font-medium">
                  −${fmtMoney(sizing.riskDollarAmount)} ({sizing.riskPercentage}%)
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[#8E95A2]">Стоп-лосс</span>
                <span className="font-mono tabular-nums text-[#F3F4F6]">
                  {formatQuote(signal.stopLoss)} ({signal.stopLossPercentage}%)
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[#8E95A2]">Объём позиции</span>
                <span className="font-mono tabular-nums text-[#F59E0B] font-semibold">
                  {sizing.positionUnits} {signal.asset.replace("USDT", "")}
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[#8E95A2]">Номинал</span>
                <span className="font-mono tabular-nums text-[#F3F4F6]">
                  ${fmtMoney(sizing.positionNotionalValue)}
                </span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[#8E95A2]">Расчётное плечо</span>
                <span className="font-mono tabular-nums text-[#10B981] font-medium">
                  {sizing.leverageRecommended}x
                </span>
              </div>
            </div>
          ) : (
            <p role="alert" className="text-xs text-[#F59E0B]">
              Проверьте депозит (от $100), цену входа и стоп-лосс.
            </p>
          )}

          <p className="text-[11px] text-[#8E95A2] leading-relaxed">
            Демо-ордер использует реальный виртуальный капитал счёта Model D и выбранный процент риска.
            Расчёт ориентировочный (без комиссии и проскальзывания). Лимитный вход моделируется сразу по указанному уровню.
          </p>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[#0C0D0F] border-t border-[#24272E] flex items-center justify-end gap-2 sticky bottom-0">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-md text-xs font-medium text-[#8E95A2] hover:text-[#F3F4F6] transition-colors"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={!valid || submitting}
            onClick={handleDeploy}
            className={`min-h-[44px] sm:min-h-[38px] flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold transition-colors active:scale-[0.98] disabled:opacity-50 ${
              isShort
                ? "bg-[#F43F5E] hover:bg-[#FB7185] text-white"
                : "bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F]"
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            <span>{submitting ? "Отправка…" : "Открыть демо-ордер"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
