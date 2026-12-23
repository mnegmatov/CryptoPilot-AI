"use client";

import React, { useState } from "react";
import { Check, X } from "lucide-react";
import { calculatePositionSize } from "@/core/risk/position-sizer";
import { TradingSignal } from "@/core/types";

interface PositionCalculatorModalProps {
  signal: TradingSignal;
  initialRisk?: number;
  isOpen: boolean;
  onClose: () => void;
  onDeploy: (riskPct: number, orderType: "MARKET" | "LIMIT") => void;
}

export const PositionCalculatorModal: React.FC<PositionCalculatorModalProps> = ({
  signal,
  initialRisk = 1,
  isOpen,
  onClose,
  onDeploy,
}) => {
  const [deposit, setDeposit] = useState("10000");
  const equity = Number(deposit);
  const [riskPercentage, setRiskPercentage] = useState<number>(initialRisk);
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT">("LIMIT");

  if (!isOpen) return null;

  const isShort = signal.stance === "SHORT" || signal.type === "SHORT";
  const entryPrice = orderType === "MARKET" ? signal.currentPrice : signal.entryRange.ideal;
  const valid = equity >= 100 && Number.isFinite(equity) && entryPrice > 0 && signal.stopLoss > 0 &&
    (isShort ? entryPrice < signal.stopLoss : entryPrice > signal.stopLoss);
  const sizing = valid ? calculatePositionSize(equity, riskPercentage, entryPrice, signal.stopLoss) : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#131518] border border-[#24272E] rounded-t-xl sm:rounded-lg w-full max-w-md max-h-[88dvh] shadow-2xl overflow-y-auto terminal-panel-scroll"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[#24272E] flex items-center justify-between sticky top-0 bg-[#131518] z-10">
          <div>
            <h3 className="text-sm font-semibold text-[#F3F4F6]">
              Калькулятор позиции · {signal.asset.replace("USDT", "/USDT")}
            </h3>
            <p className="text-xs text-[#8E95A2] mt-0.5">
              {isShort ? "Сценарий продажи (Short)" : "Сценарий покупки (Long)"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] flex items-center justify-center rounded-md text-[#8E95A2] hover:text-[#F3F4F6] hover:bg-[#1A1D22] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs text-[#8E95A2] block">Тип ордера</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setOrderType("MARKET")}
                className={`min-h-[44px] sm:min-h-[38px] py-2 px-3 rounded-md text-xs font-medium border transition-colors active:scale-[0.98] ${
                  orderType === "MARKET"
                    ? "bg-[#F59E0B]/12 border-[#F59E0B] text-[#F59E0B]"
                    : "bg-[#0C0D0F] border-[#24272E] text-[#8E95A2] hover:text-[#F3F4F6]"
                }`}
              >
                По рынку{" "}
                <span className="font-mono tabular-nums">
                  ${signal.currentPrice.toLocaleString()}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setOrderType("LIMIT")}
                className={`min-h-[44px] sm:min-h-[38px] py-2 px-3 rounded-md text-xs font-medium border transition-colors active:scale-[0.98] ${
                  orderType === "LIMIT"
                    ? "bg-[#F59E0B]/12 border-[#F59E0B] text-[#F59E0B]"
                    : "bg-[#0C0D0F] border-[#24272E] text-[#8E95A2] hover:text-[#F3F4F6]"
                }`}
              >
                Лимитный{" "}
                <span className="font-mono tabular-nums">
                  ${signal.entryRange.ideal.toLocaleString()}
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs text-[#8E95A2] block">Депозит ($)</label>
              <input
                type="number"
                inputMode="decimal"
                value={deposit} min={100} aria-label="Расчётный депозит"
                onChange={(e) => setDeposit(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0C0D0F] border border-[#24272E] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[#8E95A2] block">Риск на сделку</label>
              <select
                value={riskPercentage}
                onChange={(e) => setRiskPercentage(Number(e.target.value))}
                className="w-full min-h-[44px] sm:min-h-[38px] bg-[#0C0D0F] border border-[#24272E] rounded-md px-3 py-2 text-sm font-mono tabular-nums text-[#F3F4F6] focus:outline-none focus:border-[#F59E0B]"
              >
                <option value={0.5}>0.5% — низкий</option>
                <option value={1.0}>1.0% — базовый</option>
                <option value={1.5}>1.5% — повышенный</option>
                <option value={2.0}>2.0% — максимум</option>
              </select>
            </div>
          </div>

          {sizing ? <div className="divide-y divide-[#24272E]/80 border-t border-b border-[#24272E] text-xs">
            <div className="py-2 flex justify-between">
              <span className="text-[#8E95A2]">Потери при стопе</span>
              <span className="font-mono tabular-nums text-[#F43F5E] font-medium">
                −${sizing.riskDollarAmount} ({sizing.riskPercentage}%)
              </span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#8E95A2]">Стоп-лосс</span>
              <span className="font-mono tabular-nums text-[#F3F4F6]">
                ${signal.stopLoss.toLocaleString()} ({signal.stopLossPercentage}%)
              </span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#8E95A2]">Объём позиции</span>
              <span className="font-mono tabular-nums text-[#F59E0B] font-semibold">
                {sizing.positionUnits} {signal.asset.replace("USDT", "")}
              </span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#8E95A2]">Номинал</span>
              <span className="font-mono tabular-nums text-[#F3F4F6]">
                ${sizing.positionNotionalValue.toLocaleString()}
              </span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-[#8E95A2]">Расчётное плечо</span>
              <span className="font-mono tabular-nums text-[#10B981] font-medium">
                {sizing.leverageRecommended}x
              </span>
            </div>
          </div>

          : <p role="alert" className="text-xs text-amber-400">Проверьте депозит (от $100), цену входа и стоп.</p>}
          <p className="text-[11px] text-[#8E95A2] leading-relaxed">
            Депозит нужен для примера. Демо-ордер использует капитал Model D и выбранный процент риска.
            Расчёт приблизительный, без комиссии и проскальзывания. Лимитный вход моделируется сразу по указанному уровню.
          </p>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[#0C0D0F] border-t border-[#24272E] flex items-center justify-end gap-2 sticky bottom-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-md text-xs font-medium text-[#8E95A2] hover:text-[#F3F4F6] transition-colors"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={!valid}
            onClick={() => {
              onDeploy(riskPercentage, orderType);
              onClose();
            }}
            className={`min-h-[44px] sm:min-h-[38px] flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold transition-colors active:scale-[0.98] ${
              isShort
                ? "bg-[#F43F5E] hover:bg-[#FB7185] text-white"
                : "bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F]"
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            <span>Открыть демо-ордер</span>
          </button>
        </div>
      </div>
    </div>
  );
};
