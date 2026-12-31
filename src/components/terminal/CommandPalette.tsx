"use client";

import React, { useEffect } from "react";
import { Command } from "cmdk";
import { BarChart3, BookOpen, Search, Sparkles, Terminal, X, Zap } from "lucide-react";
import type { BotView } from "@/components/bots/AutoBotsView";
import type { NavTab } from "@/components/layout/Header";
import type { ResearchTab } from "@/components/research/ResearchHubView";
import { DEFAULT_ASSETS, WatchlistAsset } from "@/core/data/market-feed";
import { fmtStance } from "@/lib/format";
import { formatQuote } from "@/lib/quote";

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSymbol: (symbol: string) => void;
  watchlist?: WatchlistAsset[];
  signalStatuses?: Record<string, "BUY" | "SHORT" | "WAIT" | "AVOID">;
  onNavigate?: (target: { tab: NavTab; botView?: BotView; researchTab?: ResearchTab }) => void;
}

const NAV_SHORTCUTS: Array<{
  id: string;
  label: string;
  groupHint: string;
  Icon: React.FC<{ className?: string }>;
  target: { tab: NavTab; botView?: BotView; researchTab?: ResearchTab };
}> = [
  { id: "terminal", label: "Терминал", groupHint: "График", Icon: Terminal, target: { tab: "terminal" } },
  { id: "bots-overview", label: "Сводка всех 7 ботов", groupHint: "Боты", Icon: Zap, target: { tab: "bots", botView: "overview" } },
  { id: "ai-pilot", label: "Autopilot · Бот №7", groupHint: "Боты", Icon: Sparkles, target: { tab: "bots", botView: "ai-pilot" } },
  { id: "cross20", label: "Vector (LONG)", groupHint: "Боты", Icon: Zap, target: { tab: "bots", botView: "cross20" } },
  { id: "breakout", label: "Afterburner (4ч)", groupHint: "Боты", Icon: Zap, target: { tab: "bots", botView: "breakout" } },
  { id: "model-d", label: "Cruise (4ч)", groupHint: "Боты", Icon: Zap, target: { tab: "bots", botView: "model-d" } },
  { id: "shorts", label: "SHORT-боты (3)", groupHint: "Боты", Icon: Zap, target: { tab: "bots", botView: "shorts" } },
  { id: "backtest", label: "Бэктест стратегии", groupHint: "Тесты", Icon: BarChart3, target: { tab: "research", researchTab: "backtest" } },
  { id: "ml-lab", label: "ML Lab (отчёт)", groupHint: "Тесты", Icon: BarChart3, target: { tab: "research", researchTab: "ml-lab" } },
  { id: "learn", label: "Справка и обучение", groupHint: "Справка", Icon: BookOpen, target: { tab: "learn" } },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onSelectSymbol,
  watchlist,
  signalStatuses = {},
  onNavigate,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const assetList: Array<{ symbol: string; name: string; lastPrice?: number; change24h?: number }> =
    watchlist && watchlist.length > 0 ? watchlist : DEFAULT_ASSETS;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-[2px] flex items-end sm:items-start justify-center sm:pt-24 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Быстрый поиск пар и разделов"
        className="bg-[#131518] border border-[#323640] border-b-0 sm:border-b rounded-t-2xl sm:rounded-lg w-full max-w-lg max-h-[85dvh] shadow-2xl overflow-hidden flex flex-col pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <Command className="w-full flex flex-col min-h-0">
          <div className="flex items-center px-3.5 border-b border-[#24272E] shrink-0">
            <Search className="h-4 w-4 text-[#7C8494] mr-2.5 shrink-0" />
            <Command.Input
              autoFocus
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="Найти монету или раздел..."
              className="w-full bg-transparent py-3.5 sm:py-3 text-sm text-[#F3F4F6] placeholder-[#7C8494] focus:outline-none"
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть поиск"
              className="hidden sm:inline-flex text-[11px] font-mono text-[#8E95A2] hover:text-[#F3F4F6] border border-[#24272E] px-1.5 py-0.5 rounded shrink-0"
            >
              ESC
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть поиск"
              className="flex sm:hidden min-h-[44px] min-w-[44px] -mr-2 items-center justify-center rounded-md text-[#8E95A2] hover:text-[#F3F4F6] shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <Command.List className="flex-1 max-h-[60dvh] sm:max-h-96 overflow-y-auto p-1.5 terminal-panel-scroll">
            <Command.Empty className="p-6 text-center text-xs text-[#8E95A2]">
              Ничего не найдено.
            </Command.Empty>

            <Command.Group
              heading="Инструменты"
              className="text-[11px] font-medium text-[#7C8494] px-2 py-1.5"
            >
              {assetList.map((asset) => {
                const stance = signalStatuses[asset.symbol];
                const hasPrice = typeof asset.lastPrice === "number" && asset.lastPrice > 0;
                const isPos = (asset.change24h ?? 0) >= 0;
                return (
                  <Command.Item
                    key={asset.symbol}
                    value={`${asset.name} ${asset.symbol}`}
                    onSelect={() => {
                      onSelectSymbol(asset.symbol);
                      onClose();
                    }}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] sm:min-h-[38px] rounded-md text-xs hover:bg-[#1A1D22] aria-selected:bg-[#1A1D22] cursor-pointer transition-colors group"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-[#F3F4F6] group-hover:text-[#F59E0B]">
                        {asset.symbol.replace("USDT", "")}
                      </span>
                      <span className="text-[#8E95A2] truncate">{asset.name}</span>
                      {stance && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold border leading-none ${
                            stance === "BUY"
                              ? "bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30"
                              : stance === "SHORT"
                                ? "bg-[#F43F5E]/15 text-[#F43F5E] border-[#F43F5E]/30"
                                : "bg-[#1A1D22] text-[#8E95A2] border-[#24272E]"
                          }`}
                        >
                          {fmtStance(stance)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-[11px]">
                      {hasPrice ? (
                        <>
                          <span className="text-[#F3F4F6]">{formatQuote(asset.lastPrice!)}</span>
                          {typeof asset.change24h === "number" && (
                            <span className={isPos ? "text-[#10B981]" : "text-[#F43F5E]"}>
                              {isPos ? "+" : ""}
                              {asset.change24h.toFixed(2)}%
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-[#7C8494]">/USDT</span>
                      )}
                    </div>
                  </Command.Item>
                );
              })}
            </Command.Group>

            {onNavigate && (
              <Command.Group
                heading="Разделы"
                className="text-[11px] font-medium text-[#7C8494] px-2 py-1.5 mt-1 border-t border-[#24272E]"
              >
                {NAV_SHORTCUTS.map(({ id, label, groupHint, Icon, target }) => (
                  <Command.Item
                    key={id}
                    value={`${label} ${groupHint}`}
                    onSelect={() => {
                      onNavigate(target);
                      onClose();
                    }}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 min-h-[44px] sm:min-h-[36px] rounded-md text-xs hover:bg-[#1A1D22] aria-selected:bg-[#1A1D22] cursor-pointer transition-colors group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className="h-3.5 w-3.5 text-[#7C8494] group-hover:text-[#F59E0B] shrink-0" />
                      <span className="text-[#F3F4F6] truncate">{label}</span>
                    </div>
                    <span className="text-[10px] text-[#7C8494] shrink-0">{groupHint}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </div>
    </div>
  );
};
