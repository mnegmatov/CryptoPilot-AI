"use client";

import React from "react";
import { BarChart2, BarChart3, BookOpen, Brain, Compass, Search, Sparkles, Terminal, Zap } from "lucide-react";
import { MarketContextData } from "@/core/types";

export type NavTab = "terminal" | "ai-pilot" | "bots" | "comparison" | "backtest" | "ml-lab" | "learn";

interface HeaderProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  context: MarketContextData | null;
  onOpenSearch: () => void;
}

const REGIME_LABELS: Record<string, string> = {
  TRENDING_BULL: "Бычий рынок",
  TRENDING_BEAR: "Медвежий рынок",
  CHOPPY_RANGE: "Боковик",
  HIGH_VOLATILITY_EXPANSION: "Высокая волатильность",
};

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: "terminal", label: "Терминал", Icon: Terminal },
  { id: "ai-pilot", label: "AI Pilot", Icon: Sparkles },
  { id: "bots", label: "Авто-боты", Icon: Zap },
  { id: "comparison", label: "Сравнение", Icon: BarChart2 },
  { id: "backtest", label: "Бэктест", Icon: BarChart3 },
  { id: "ml-lab", label: "ML Lab", Icon: Brain },
  { id: "learn", label: "Как это работает", Icon: BookOpen },
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  context,
  onOpenSearch,
}) => {
  const regimeLabel = context
    ? REGIME_LABELS[context.marketRegime] ||
      (context.marketRegime as string).replace(/_/g, " ").toLowerCase()
    : null;

  const regimeColor =
    context?.marketRegime === "TRENDING_BULL"
      ? "text-[#10B981]"
      : context?.marketRegime === "TRENDING_BEAR"
      ? "text-[#F43F5E]"
      : "text-[#F3F4F6]";

  const fundingVal = context?.fundingRate ?? null;
  const fundingColor =
    fundingVal === null
      ? "text-[#F3F4F6]"
      : fundingVal >= 0
      ? "text-[#10B981]"
      : "text-[#F43F5E]";

  const activeMobileTabRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    activeMobileTabRef.current?.scrollIntoView({
      inline: "center",
      block: "nearest",
    });
  }, [activeTab]);

  return (
    <header className="border-b border-[#24272E] bg-[#0C0D0F] pt-[env(safe-area-inset-top)] sticky top-0 z-40 w-full min-w-0 shrink-0">
      {/* Main Top Bar */}
      <div className="h-12 px-3 md:px-4 flex items-center justify-between w-full min-w-0 gap-4">
        {/* Left: Brand + Desktop 4-Tab Nav */}
        <div className="flex items-center h-full min-w-0 gap-4">
          <button
            type="button"
            onClick={() => setActiveTab("terminal")}
            className="flex items-center gap-2.5 cursor-pointer shrink-0 focus:outline-none focus-visible:ring-1 focus-visible:ring-[#F59E0B] rounded-md"
            aria-label="CryptoPilot — перейти в терминал"
          >
            <div className="h-6 w-6 rounded-md bg-[#F59E0B] flex items-center justify-center shrink-0">
              <Compass className="h-3.5 w-3.5 text-[#0C0D0F] stroke-[2.5]" />
            </div>
            <span className="font-semibold tracking-tight text-[#F3F4F6] text-sm">
              CryptoPilot
            </span>
          </button>

          <div className="hidden md:block h-4 w-px bg-[#24272E] shrink-0" />

          {/* Desktop Navigation Tabs (>= md) */}
          <nav
            aria-label="Основная навигация"
            className="hidden md:flex h-full items-center gap-1"
          >
            {NAV_ITEMS.map(({ id, label, Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
              onClick={() => setActiveTab(id)}
                  className={`relative h-full flex items-center gap-1.5 px-3 text-[13px] whitespace-nowrap transition-colors border-b-2 ${
                    isActive
                      ? "border-[#F59E0B] text-[#F3F4F6] font-medium"
                      : "border-transparent text-[#8E95A2] hover:text-[#F3F4F6] font-normal"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isActive ? "text-[#F59E0B]" : "text-[#5F6673]"
                    }`}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: Quiet Market Strip (xl+) + Command Search */}
        <div className="flex items-center gap-4 shrink-0">
          {context && (
            <div className="hidden xl:flex items-center gap-2 text-xs text-[#8E95A2]">
              <span>
                Страх/Жадность{" "}
                <span className="font-mono tabular-nums text-[#F3F4F6] font-medium">
                  {context.fearGreedIndex !== null ? context.fearGreedIndex : "—"}
                </span>
              </span>
              <span className="text-[#323640]">·</span>
              <span>
                Фандинг{" "}
                <span className={`font-mono tabular-nums font-medium ${fundingColor}`}>
                  {fundingVal !== null
                    ? `${fundingVal >= 0 ? "+" : ""}${(fundingVal * 100).toFixed(4)}%`
                    : "—"}
                </span>
              </span>
              <span className="text-[#323640]">·</span>
              <span className={`font-medium ${regimeColor}`}>{regimeLabel}</span>
            </div>
          )}

          {/* Desktop ⌘K Trigger */}
          <button
            type="button"
            onClick={onOpenSearch}
            className="hidden md:flex items-center gap-2 bg-[#131518] hover:bg-[#1A1D22] text-[#8E95A2] hover:text-[#F3F4F6] px-2.5 py-1 rounded-md border border-[#24272E] hover:border-[#323640] text-xs transition-colors"
            aria-label="Открыть быстрый поиск (⌘K)"
          >
            <Search className="h-3.5 w-3.5 text-[#5F6673]" />
            <kbd className="font-mono text-[11px] text-[#8E95A2]">⌘K</kbd>
          </button>

          {/* Mobile Search Button (>= 44px touch target) */}
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex md:hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-md bg-[#131518] text-[#8E95A2] hover:text-[#F3F4F6] border border-[#24272E] active:scale-95 transition-transform"
            aria-label="Поиск актива"
          >
            <Search className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Mobile Horizontal Scroll Navigation Bar (< md) */}
      <nav
        aria-label="Мобильная навигация"
        className="flex md:hidden overflow-x-auto no-scrollbar scroll-smooth items-center gap-1 px-1.5 py-1.5 bg-[#0C0D0F] border-t border-[#24272E] w-full min-w-0"
      >
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              ref={isActive ? activeMobileTabRef : undefined}
              type="button"
              aria-current={isActive ? "page" : undefined}
              onClick={() => setActiveTab(id)}
              className={`min-h-[44px] px-3 py-2 rounded-md text-xs flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap transition-colors active:scale-[0.98] ${
                isActive
                  ? "bg-[#F59E0B] text-[#0C0D0F] font-semibold"
                  : "bg-[#131518] text-[#8E95A2] hover:text-[#F3F4F6] border border-[#24272E] font-medium"
              }`}
            >
              <Icon className="hidden min-[480px]:block h-4 w-4 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
};
