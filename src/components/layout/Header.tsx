"use client";

import React, { useEffect, useRef, useState } from "react";
import { Activity, BarChart3, BookOpen, Compass, Search, Terminal, Zap } from "lucide-react";
import { MarketContextData } from "@/core/types";

export type NavTab = "terminal" | "bots" | "research" | "learn";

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
  HIGH_VOLATILITY_EXPANSION: "Волатильность",
};

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: "terminal", label: "Терминал", Icon: Terminal },
  { id: "bots", label: "Боты", Icon: Zap },
  { id: "research", label: "Тесты", Icon: BarChart3 },
  { id: "learn", label: "Справка", Icon: BookOpen },
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  context,
  onOpenSearch,
}) => {
  const [pulseOpen, setPulseOpen] = useState(false);
  const [isMac, setIsMac] = useState(true);
  const pulseRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setIsMac(
      typeof navigator !== "undefined" &&
        /(Mac|iPhone|iPad|iPod)/i.test(navigator.platform || navigator.userAgent)
    );
  }, []);

  useEffect(() => {
    if (!pulseOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPulseOpen(false);
    };
    const onClickOutside = (e: PointerEvent) => {
      if (pulseRef.current && !pulseRef.current.contains(e.target as Node)) {
        setPulseOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onClickOutside);
    };
  }, [pulseOpen]);

  const regimeLabel = context
    ? REGIME_LABELS[context.marketRegime] || "Нейтральный рынок"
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

  const fgVal = context?.fearGreedIndex ?? null;
  const fgColor =
    fgVal === null
      ? "text-[#F3F4F6]"
      : fgVal >= 60
        ? "text-[#10B981]"
        : fgVal <= 35
          ? "text-[#F43F5E]"
          : "text-[#F59E0B]";

  return (
    <header className="border-b border-[#24272E] bg-[#0C0D0F] pt-[env(safe-area-inset-top)] sticky top-0 z-40 w-full min-w-0 shrink-0">
      <div className="h-12 px-3 md:px-4 flex items-center justify-between w-full min-w-0 gap-3">
        {/* Left: Brand + Desktop 4-Tab Nav */}
        <div className="flex items-center h-full min-w-0 gap-4">
          <button
            type="button"
            onClick={() => setActiveTab("terminal")}
            className="flex items-center gap-2 cursor-pointer shrink-0 rounded-md focus-visible:ring-1 focus-visible:ring-[#F59E0B]"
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
                      isActive ? "text-[#F59E0B]" : "text-[#7C8494]"
                    }`}
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: Quiet Market Strip (xl+) + Compact Pulse Popover (< xl) + Search */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {context && (
            <>
              <div className="hidden xl:flex items-center gap-2 text-xs text-[#8E95A2]">
                <span>
                  Страх/Жадность{" "}
                  <span className={`font-mono tabular-nums font-medium ${fgColor}`}>
                    {fgVal !== null ? fgVal : "—"}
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

              {/* Compact Market Pulse button for mobile & laptops (< xl) */}
              <div ref={pulseRef} className="relative xl:hidden">
                <button
                  type="button"
                  onClick={() => setPulseOpen((v) => !v)}
                  aria-expanded={pulseOpen}
                  aria-label="Пульс рынка: Страх/Жадность, Фандинг, Режим"
                  className="min-h-[44px] md:min-h-[30px] px-2.5 flex items-center gap-1.5 rounded-md bg-[#131518] hover:bg-[#1A1D22] border border-[#24272E] text-xs transition-colors active:scale-95"
                >
                  <Activity className={`h-3.5 w-3.5 shrink-0 ${regimeColor}`} />
                  <span className={`font-mono tabular-nums font-medium ${fgColor}`}>
                    {fgVal !== null ? fgVal : "—"}
                  </span>
                  <span className="hidden sm:inline text-[#8E95A2] text-[11px]">{regimeLabel}</span>
                </button>

                {pulseOpen && (
                  <div
                    role="dialog"
                    aria-label="Рыночный контекст"
                    className="absolute right-0 top-full mt-2 w-60 rounded-lg border border-[#323640] bg-[#131518] shadow-2xl p-3 text-xs space-y-2.5 z-50"
                  >
                    <div className="font-semibold text-[#F3F4F6]">Пульс рынка</div>
                    <div className="space-y-1.5 border-t border-[#24272E] pt-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#8E95A2]">Страх / Жадность</span>
                        <span className={`font-mono tabular-nums font-semibold ${fgColor}`}>
                          {fgVal !== null ? `${fgVal} / 100` : "—"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#8E95A2]">Фандинг (BTC)</span>
                        <span className={`font-mono tabular-nums font-semibold ${fundingColor}`}>
                          {fundingVal !== null
                            ? `${fundingVal >= 0 ? "+" : ""}${(fundingVal * 100).toFixed(4)}%`
                            : "—"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#8E95A2]">Режим рынка</span>
                        <span className={`font-medium ${regimeColor}`}>{regimeLabel}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Desktop ⌘K / Ctrl+K Trigger */}
          <button
            type="button"
            onClick={onOpenSearch}
            className="hidden md:flex items-center gap-2 bg-[#131518] hover:bg-[#1A1D22] text-[#8E95A2] hover:text-[#F3F4F6] px-2.5 py-1 rounded-md border border-[#24272E] hover:border-[#323640] text-xs transition-colors active:scale-95"
            aria-label={`Открыть быстрый поиск (${isMac ? "⌘K" : "Ctrl+K"})`}
          >
            <Search className="h-3.5 w-3.5 text-[#7C8494]" />
            <span className="hidden lg:inline text-[11px]">Поиск</span>
            <kbd className="font-mono text-[11px] text-[#8E95A2]">{isMac ? "⌘K" : "Ctrl+K"}</kbd>
          </button>

          {/* Mobile Search Button (>= 44px touch target) */}
          <button
            type="button"
            onClick={onOpenSearch}
            className="flex md:hidden min-h-[44px] min-w-[44px] items-center justify-center rounded-md bg-[#131518] text-[#8E95A2] hover:text-[#F3F4F6] border border-[#24272E] active:scale-95 transition-transform"
            aria-label="Поиск актива и разделов"
          >
            <Search className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
