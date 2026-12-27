"use client";

import React from "react";
import { BarChart3, Brain } from "lucide-react";
import { BacktestView } from "@/components/backtest/BacktestView";
import { MLLabView } from "@/components/ml-lab/MLLabView";

export type ResearchTab = "backtest" | "ml-lab";

interface ResearchHubViewProps {
  activeTab: ResearchTab;
  onTabChange: (tab: ResearchTab) => void;
  initialSymbol?: string;
}

export const ResearchHubView: React.FC<ResearchHubViewProps> = ({
  activeTab,
  onTabChange,
  initialSymbol = "BTCUSDT",
}) => {
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0C0D0F] overflow-hidden w-full max-w-full min-w-0">
      {/* Unified Research Sub-Switcher */}
      <div className="border-b border-[#24272E] bg-[#131518] shrink-0 w-full min-w-0">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-[#0C0D0F] p-0.5 rounded-md border border-[#24272E]">
            <button
              type="button"
              aria-pressed={activeTab === "backtest"}
              onClick={() => onTabChange("backtest")}
              className={`min-h-[40px] sm:min-h-[32px] px-3 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98] ${
                activeTab === "backtest"
                  ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40"
                  : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5 shrink-0" />
              <span>Бэктест</span>
            </button>
            <button
              type="button"
              aria-pressed={activeTab === "ml-lab"}
              onClick={() => onTabChange("ml-lab")}
              className={`min-h-[40px] sm:min-h-[32px] px-3 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap active:scale-[0.98] ${
                activeTab === "ml-lab"
                  ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40"
                  : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
              }`}
            >
              <Brain className="h-3.5 w-3.5 shrink-0" />
              <span>ML Lab</span>
            </button>
          </div>

          <p className="hidden md:block text-xs text-[#8E95A2] truncate">
            {activeTab === "backtest"
              ? "Историческая проверка стратегии терминала с учётом комиссий"
              : "Исследовательский отчёт по ML-прогнозам цены (BTC / ETH · 1ч)"}
          </p>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden w-full max-w-full min-w-0">
        {activeTab === "backtest" ? (
          <BacktestView initialSymbol={initialSymbol} />
        ) : (
          <MLLabView />
        )}
      </div>
    </div>
  );
};
