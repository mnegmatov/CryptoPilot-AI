"use client";

import React from "react";
import { Activity, Layers, Zap } from "lucide-react";
import { BreakoutPaperView } from "@/components/breakout-paper/BreakoutPaperView";
import { Cross20View } from "@/components/paper/Cross20View";
import { PaperTradingView } from "@/components/paper/PaperTradingView";
import type { WatchlistAsset } from "@/core/data/market-feed";

export type BotStrategy = "shorts" | "cross20" | "breakout" | "model-d";

interface AutoBotsViewProps {
  strategy: BotStrategy;
  onStrategyChange: (strategy: BotStrategy) => void;
  watchlist: WatchlistAsset[];
  marketTime: number | null;
}

export const AutoBotsView: React.FC<AutoBotsViewProps> = ({
  strategy,
  onStrategyChange,
  watchlist,
  marketTime,
}) => {
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0C0D0F] overflow-hidden w-full max-w-full min-w-0">
      {/* Unified 3-Bot Switcher Bar */}
      <div className="border-b border-[#24272E] bg-[#131518] px-3 sm:px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0 w-full min-w-0">
        <div className="flex items-center gap-3 min-w-0 flex-wrap w-full sm:w-auto">
          <div className="flex overflow-x-auto no-scrollbar bg-[#0C0D0F] p-0.5 rounded-md border border-[#24272E] shrink-0 max-w-full">
            <button
              type="button"
              onClick={() => onStrategyChange("cross20")}
              className={`min-h-[40px] sm:min-h-[30px] px-2 sm:px-3 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 active:scale-[0.98] ${
                strategy === "cross20"
                  ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40"
                  : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
              }`}
            >
              <Layers className="hidden sm:block h-3.5 w-3.5 shrink-0" />
              <span>Cross20</span>
            </button>
            <button
              type="button"
              onClick={() => onStrategyChange("breakout")}
              className={`min-h-[40px] sm:min-h-[30px] px-2 sm:px-3 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 active:scale-[0.98] ${
                strategy === "breakout"
                  ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40"
                  : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
              }`}
            >
              <Zap className="hidden sm:block h-3.5 w-3.5 shrink-0" />
              <span>Пробой<span className="hidden sm:inline"> V2 (4H)</span></span>
            </button>
            <button
              type="button"
              onClick={() => onStrategyChange("model-d")}
              className={`min-h-[40px] sm:min-h-[30px] px-2 sm:px-3 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 active:scale-[0.98] ${
                strategy === "model-d"
                  ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40"
                  : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
              }`}
            >
              <Activity className="hidden sm:block h-3.5 w-3.5 shrink-0" />
              <span>Model D<span className="hidden sm:inline"> (4H)</span></span>
            </button>
            <button type="button" aria-pressed={strategy === "shorts"}
              onClick={() => onStrategyChange("shorts")}
              className="min-h-[40px] sm:min-h-[30px] px-2.5 rounded text-xs font-semibold text-rose-400 border border-transparent aria-pressed:border-rose-400/50 aria-pressed:bg-rose-400/10">
              SHORT
            </button>
          </div>

          <p className="text-xs text-[#8E95A2] hidden lg:block truncate">
            {strategy === "shorts" ? "Три отдельных демосчёта на падение" : strategy === "cross20"
              ? "Сводка и сравнение всех 3 ботов в реальном времени"
              : strategy === "breakout"
                ? "Пробой 20-свечного канала с фильтром объёма и стопом 2×ATR"
                : "Следование за 4H-трендом на откатах к EMA20 со структурным трейлинг-стопом"}
          </p>
        </div>

        <span className="hidden sm:inline-block text-[11px] text-[#8E95A2] bg-[#0C0D0F] border border-[#24272E] px-2.5 py-1 rounded-md shrink-0 whitespace-nowrap">
          Демо-счёт · виртуальные средства
        </span>
      </div>

      {/* Active Strategy Content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden w-full max-w-full min-w-0">
        {strategy === "cross20" || strategy === "shorts" ? (
          <Cross20View key={strategy} shortOnly={strategy === "shorts"} watchlist={watchlist} marketTime={marketTime} />
        ) : strategy === "breakout" ? (
          <BreakoutPaperView />
        ) : (
          <PaperTradingView />
        )}
      </div>
    </div>
  );
};
