"use client";

import React from "react";
import { Activity, BarChart2, Layers, Sparkles, TrendingDown, Zap } from "lucide-react";
import { AiPilotView } from "@/components/ai-pilot/AiPilotView";
import { BreakoutPaperView } from "@/components/breakout-paper/BreakoutPaperView";
import { ComparisonView } from "@/components/comparison/ComparisonView";
import { Cross20View } from "@/components/paper/Cross20View";
import { PaperTradingView } from "@/components/paper/PaperTradingView";
import type { WatchlistAsset } from "@/core/data/market-feed";

export type BotView = "overview" | "ai-pilot" | "cross20" | "breakout" | "model-d" | "shorts";
export type BotStrategy = BotView;

interface AutoBotsViewProps {
  view: BotView;
  onViewChange: (view: BotView) => void;
  watchlist: WatchlistAsset[];
  marketTime: number | null;
}

const TABS: Array<{
  id: BotView;
  label: string;
  Icon: React.FC<{ className?: string }>;
  tone?: "rose";
}> = [
  { id: "overview", label: "Сводка (7)", Icon: BarChart2 },
  { id: "ai-pilot", label: "Autopilot", Icon: Sparkles },
  { id: "cross20", label: "Vector", Icon: Layers },
  { id: "breakout", label: "Afterburner", Icon: Zap },
  { id: "model-d", label: "Cruise", Icon: Activity },
  { id: "shorts", label: "SHORT (3)", Icon: TrendingDown, tone: "rose" },
];

const VIEW_DESCRIPTIONS: Record<BotView, string> = {
  overview: "Сравнение всех 7 автономных демо-ботов",
  "ai-pilot": "ML-фильтр режимов с независимым Risk Manager",
  cross20: "Пересечение EMA20 / EMA50 · LONG (4ч)",
  breakout: "Пробой 20-свечного канала с фильтром объёма · LONG (4ч)",
  "model-d": "Откаты к EMA20 со структурным трейлингом · LONG (4ч)",
  shorts: "Три изолированных демо-счёта на падение · SHORT (4ч)",
};

export const AutoBotsView: React.FC<AutoBotsViewProps> = ({
  view,
  onViewChange,
  watchlist,
  marketTime,
}) => {
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0C0D0F] overflow-hidden w-full max-w-full min-w-0">
      {/* Unified Bots Hub Switcher Bar */}
      <div className="border-b border-[#24272E] bg-[#131518] shrink-0 w-full min-w-0">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-3">
          <div className="flex overflow-x-auto no-scrollbar bg-[#0C0D0F] p-0.5 rounded-md border border-[#24272E] gap-0.5 max-w-full">
            {TABS.map(({ id, label, Icon, tone }) => {
              const isActive = view === id;
              const activeCls =
                tone === "rose"
                  ? "bg-[#F43F5E]/15 text-[#F43F5E] border border-[#F43F5E]/45"
                  : "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40";
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onViewChange(id)}
                  className={`min-h-[40px] sm:min-h-[32px] px-2.5 sm:px-3 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 active:scale-[0.98] ${
                    isActive
                      ? activeCls
                      : tone === "rose"
                        ? "text-[#F43F5E]/80 hover:text-[#F43F5E] border border-transparent"
                        : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          <p className="text-xs text-[#8E95A2] hidden lg:block truncate">
            {VIEW_DESCRIPTIONS[view]}
          </p>
        </div>
      </div>

      {/* Active Bot View */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden w-full max-w-full min-w-0">
        {view === "overview" && <ComparisonView onSelectBot={onViewChange} />}
        {view === "ai-pilot" && <AiPilotView />}
        {(view === "cross20" || view === "shorts") && (
          <Cross20View
            key={view}
            shortOnly={view === "shorts"}
            watchlist={watchlist}
            marketTime={marketTime}
          />
        )}
        {view === "breakout" && <BreakoutPaperView />}
        {view === "model-d" && <PaperTradingView />}
      </div>
    </div>
  );
};
