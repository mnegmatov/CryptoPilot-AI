"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, RefreshCw, Search, X } from "lucide-react";
import { WatchlistAsset } from "@/core/data/market-feed";
import { fmtStance } from "@/lib/format";
import { formatQuote as formatPrice } from "@/lib/quote";

interface WatchlistProps {
  assets: WatchlistAsset[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  signalStatuses?: Record<string, "BUY" | "SHORT" | "WAIT" | "AVOID">;
  loading: boolean;
  error?: string | null;
  isStale?: boolean;
  lastUpdated?: number | null;
  onRetry?: () => void;
  onCloseMobileDrawer?: () => void;
}

export const Watchlist: React.FC<WatchlistProps> = ({
  assets,
  selectedSymbol,
  onSelectSymbol,
  signalStatuses = {},
  loading,
  error,
  isStale,
  lastUpdated,
  onRetry,
  onCloseMobileDrawer,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [showFilter, setShowFilter] = useState(false);
  const [filterMode, setFilterMode] = useState<"all" | "signals">("all");

  const handleSelect = (symbol: string) => {
    onSelectSymbol(symbol);
    if (onCloseMobileDrawer) {
      onCloseMobileDrawer();
    }
  };

  const handleToggleFilter = () => {
    setShowFilter((prev) => {
      if (prev) setSearchQuery("");
      return !prev;
    });
  };

  const actionableCount = useMemo(
    () =>
      assets.filter((a) => {
        const s = signalStatuses[a.symbol];
        return s === "BUY" || s === "SHORT";
      }).length,
    [assets, signalStatuses]
  );

  const filteredAssets = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    let list = assets;

    if (filterMode === "signals") {
      list = list.filter((asset) => {
        const s = signalStatuses[asset.symbol];
        return s === "BUY" || s === "SHORT";
      });
    }

    if (q) {
      list = list.filter(
        (asset) =>
          asset.symbol.toLowerCase().includes(q) ||
          asset.name.toLowerCase().includes(q)
      );
    }

    return list;
  }, [assets, searchQuery, filterMode, signalStatuses]);

  return (
    <aside className="w-full lg:w-[252px] shrink-0 bg-[#131518] lg:border-r border-[#24272E] flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="h-12 lg:h-11 px-3 border-b border-[#24272E] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[13px] font-semibold text-[#F3F4F6] tracking-tight truncate">
            Инструменты
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[#7C8494]">
            {filteredAssets.length}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleToggleFilter}
            title="Фильтр по названию"
            aria-label={showFilter ? "Скрыть фильтр" : "Фильтр инструментов"}
            aria-expanded={showFilter}
            className={`min-h-[44px] min-w-[44px] lg:min-h-[28px] lg:min-w-[28px] flex items-center justify-center rounded-md transition-colors active:scale-95 ${
              showFilter || searchQuery
                ? "text-[#F59E0B] bg-[#1A1D22]"
                : "text-[#8E95A2] hover:text-[#F3F4F6] hover:bg-[#1A1D22]"
            }`}
          >
            <Search className="h-4 w-4 lg:h-3.5 lg:w-3.5" />
          </button>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={loading}
              title="Обновить котировки"
              aria-label="Обновить котировки"
              className="min-h-[44px] min-w-[44px] lg:min-h-[28px] lg:min-w-[28px] flex items-center justify-center rounded-md text-[#8E95A2] hover:text-[#F3F4F6] hover:bg-[#1A1D22] transition-colors disabled:opacity-50 active:scale-95"
            >
              <RefreshCw
                className={`h-4 w-4 lg:h-3.5 lg:w-3.5 ${loading ? "animate-spin text-[#F59E0B]" : ""}`}
              />
            </button>
          )}
          {onCloseMobileDrawer && (
            <button
              type="button"
              onClick={onCloseMobileDrawer}
              aria-label="Закрыть список инструментов"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md text-[#8E95A2] hover:text-[#F3F4F6] hover:bg-[#1A1D22] transition-colors active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Quick Filter Switch: All / Signals */}
      <div
        role="tablist"
        aria-label="Фильтр пар"
        className="px-2.5 py-2 border-b border-[#24272E] bg-[#0C0D0F]/60 flex items-center gap-1 shrink-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={filterMode === "all"}
          onClick={() => setFilterMode("all")}
          className={`flex-1 min-h-[40px] lg:min-h-[28px] rounded-md text-xs font-medium transition-colors active:scale-[0.98] ${
            filterMode === "all"
              ? "bg-[#1A1D22] text-[#F3F4F6] border border-[#323640]"
              : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
          }`}
        >
          Все
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filterMode === "signals"}
          onClick={() => setFilterMode("signals")}
          className={`flex-1 min-h-[40px] lg:min-h-[28px] rounded-md text-xs font-medium transition-colors flex items-center justify-center gap-1.5 active:scale-[0.98] ${
            filterMode === "signals"
              ? "bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/40"
              : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
          }`}
        >
          <span>Сигналы</span>
          {actionableCount > 0 && (
            <span className="font-mono tabular-nums text-[10px] px-1 rounded bg-[#10B981]/15 text-[#10B981]">
              {actionableCount}
            </span>
          )}
        </button>
      </div>

      {filterMode === "signals" && (
        <p className="px-3 py-2 text-[11px] text-[#8E95A2] border-b border-[#24272E]/60 leading-relaxed">
          Проверено {assets.filter((a) => signalStatuses[a.symbol]).length} из {assets.length} пар за сеанс. Выберите пару во вкладке «Все» для расчёта.
        </p>
      )}

      {/* Collapsible Search Input */}
      {(showFilter || searchQuery) && (
        <div className="p-2 border-b border-[#24272E] bg-[#0C0D0F] shrink-0">
          <div className="relative flex items-center">
            <Search className="h-3.5 w-3.5 text-[#7C8494] absolute left-2.5 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Найти пару..."
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              aria-label="Поиск пары по названию"
              className="w-full min-h-[40px] lg:min-h-[32px] bg-[#131518] border border-[#24272E] rounded-md pl-8 pr-8 py-1.5 text-xs text-[#F3F4F6] placeholder-[#7C8494] focus:outline-none focus:border-[#F59E0B] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Очистить поиск"
                className="absolute right-1 min-h-[32px] min-w-[32px] flex items-center justify-center rounded text-[#8E95A2] hover:text-[#F3F4F6]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Stale Data Notice */}
      {isStale && (
        <div className="px-3 py-2 bg-[#F59E0B]/10 border-b border-[#F59E0B]/25 text-[11px] text-[#FBBF24] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
            <span className="truncate">
              Устарело ·{" "}
              <span className="font-mono tabular-nums">
                {lastUpdated
                  ? new Date(lastUpdated).toLocaleTimeString("ru-RU", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "офлайн"}
              </span>
            </span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[32px] px-2 rounded text-[11px] font-medium text-[#F59E0B] hover:text-[#FBBF24] hover:bg-[#F59E0B]/10 shrink-0"
            >
              Повтор
            </button>
          )}
        </div>
      )}

      {/* Content */}
      {error && assets.length === 0 ? (
        <div className="flex-1 p-4 flex flex-col items-center justify-center text-center gap-2.5">
          <AlertTriangle className="h-5 w-5 text-[#F59E0B]" />
          <div className="text-xs font-medium text-[#F3F4F6]">Котировки недоступны</div>
          <div className="text-[11px] text-[#8E95A2] max-w-[190px] leading-relaxed">
            {error}
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-1 px-3.5 py-2 min-h-[44px] bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F] text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 active:scale-[0.98]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Повторить</span>
            </button>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto divide-y divide-[#24272E]/70 terminal-panel-scroll pb-[env(safe-area-inset-bottom)]">
          {loading && assets.length === 0 ? (
            <div className="p-3 space-y-3">
              {[1, 2, 3, 4, 5, 6, 7].map((i) => (
                <div key={i} className="animate-pulse flex items-center justify-between py-2">
                  <div className="h-3.5 bg-[#1A1D22] rounded w-16" />
                  <div className="h-2 bg-[#1A1D22] rounded w-10" />
                  <div className="space-y-1.5 flex flex-col items-end">
                    <div className="h-3.5 bg-[#1A1D22] rounded w-16" />
                    <div className="h-2.5 bg-[#1A1D22] rounded w-10" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredAssets.length === 0 ? (
            <div className="p-6 text-center space-y-2.5">
              <p className="text-xs text-[#8E95A2] leading-relaxed">
                {filterMode === "signals"
                  ? "Активных сигналов (LONG / SHORT) среди проверенных пар сейчас нет."
                  : "Пара не найдена"}
              </p>
              {filterMode === "signals" && (
                <button
                  type="button"
                  onClick={() => setFilterMode("all")}
                  className="px-3 py-1.5 min-h-[40px] rounded-md text-xs font-medium bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/35 active:scale-[0.98]"
                >
                  Показать все
                </button>
              )}
            </div>
          ) : (
            filteredAssets.map((asset) => {
              const isSelected = selectedSymbol === asset.symbol;
              const isPositive = asset.change24h >= 0;
              const isFlat = Math.abs(asset.change24h) < 0.4;
              const rangeColor = isFlat
                ? "#7C8494"
                : isPositive
                  ? "#10B981"
                  : "#F43F5E";
              const range = asset.high24h - asset.low24h;
              const pctPos = range > 0 ? Math.max(0, Math.min(100, ((asset.lastPrice - asset.low24h) / range) * 100)) : 50;
              const stance = signalStatuses[asset.symbol];

              return (
                <button
                  key={asset.symbol}
                  type="button"
                  aria-current={isSelected ? "true" : undefined}
                  onClick={() => handleSelect(asset.symbol)}
                  className={`w-full text-left px-3 py-2.5 min-h-[58px] transition-colors flex items-center justify-between gap-2 border-l-2 active:bg-[#1A1D22] ${
                    isSelected
                      ? "bg-[#1A1D22] border-l-[#F59E0B]"
                      : "border-l-transparent hover:bg-[#1A1D22]/55"
                  }`}
                >
                  {/* Pair */}
                  <div className="min-w-0 shrink-0">
                    <div className="flex items-baseline leading-none">
                      <span
                        className={`text-xs font-semibold tracking-tight ${
                          isSelected ? "text-[#F3F4F6]" : "text-[#E5E7EB]"
                        }`}
                      >
                        {asset.symbol.replace("USDT", "")}
                      </span>
                      <span className="text-[10px] text-[#7C8494]">/USDT</span>
                    </div>
                    {stance && (
                      <span
                        className={`inline-block mt-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold leading-none tracking-wide ${
                          stance === "BUY"
                            ? "bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30"
                            : stance === "SHORT"
                              ? "bg-[#F43F5E]/15 text-[#F43F5E] border border-[#F43F5E]/30"
                              : "bg-[#1F232A] text-[#8E95A2] border border-[#24272E]"
                        }`}
                      >
                        {fmtStance(stance)}
                      </span>
                    )}
                  </div>

                  {/* Compact 24h price position bar */}
                  {asset.low24h > 0 && asset.lastPrice > 0 && range >= 0 && (
                    <div
                      className="hidden sm:flex flex-col items-center gap-0.5 w-11 shrink-0"
                      title={`Диапазон 24ч: ${formatPrice(asset.low24h)} — ${formatPrice(asset.high24h)}`}
                      aria-label={`Позиция в диапазоне 24 часа: ${Math.round(pctPos)}%`}
                    >
                      <div className="relative w-full h-1 rounded-full bg-[#24272E]">
                        <div
                          className="h-full rounded-full opacity-50"
                          style={{ width: `${pctPos}%`, backgroundColor: rangeColor }}
                        />
                        <span
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-2 w-2 rounded-full border border-[#131518]"
                          style={{ left: `${pctPos}%`, backgroundColor: rangeColor }}
                        />
                      </div>
                      <span className="text-[9px] font-mono text-[#7C8494] leading-none">24ч</span>
                    </div>
                  )}

                  {/* Price & 24h change */}
                  <div className="text-right shrink-0 min-w-[68px]">
                    <div className="font-mono tabular-nums text-[12px] font-medium text-[#F3F4F6] leading-tight">
                      {formatPrice(asset.lastPrice)}
                    </div>
                    <div
                      className={`font-mono tabular-nums text-[11px] font-medium leading-tight mt-0.5 ${
                        isFlat
                          ? "text-[#8E95A2]"
                          : isPositive
                            ? "text-[#10B981]"
                            : "text-[#F43F5E]"
                      }`}
                    >
                      {asset.lastPrice > 0 ? `${isPositive ? "+" : ""}${asset.change24h.toFixed(2)}%` : "—"}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
};
