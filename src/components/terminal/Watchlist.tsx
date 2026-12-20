"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, RefreshCw, Search } from "lucide-react";
import { WatchlistAsset } from "@/core/data/market-feed";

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

function buildSparklinePoints(asset: WatchlistAsset): string {
  const { symbol, lastPrice, low24h, high24h, change24h } = asset;
  const width = 44;
  const height = 18;
  const padY = 2;
  const usableH = height - padY * 2;

  let seed = 0;
  for (let i = 0; i < symbol.length; i++) {
    seed = (seed * 31 + symbol.charCodeAt(i)) % 997;
  }

  const count = 10;
  const range = Math.max(high24h - low24h, lastPrice * 0.01, 0.0001);
  const endNorm = Math.min(1, Math.max(0, (lastPrice - low24h) / range));
  const startBias =
    change24h >= 0.4
      ? Math.max(0.08, endNorm - 0.55)
      : change24h <= -0.4
      ? Math.min(0.92, endNorm + 0.55)
      : endNorm;

  const pts: string[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const wave =
      Math.sin(seed * 0.17 + i * 1.35) * 0.16 +
      Math.cos(seed * 0.09 + i * 2.1) * 0.08;
    const base = startBias + (endNorm - startBias) * t;
    const clamped =
      i === count - 1
        ? endNorm
        : Math.min(0.98, Math.max(0.02, base + wave * (1 - Math.abs(t - 0.5) * 0.6)));
    const x = (t * width).toFixed(1);
    const y = (padY + (1 - clamped) * usableH).toFixed(1);
    pts.push(`${x},${y}`);
  }
  return pts.join(" ");
}

function formatPrice(price: number): string {
  if (price <= 0) return "—";
  if (price >= 1000) {
    return `$${price.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  }
  if (price >= 1) {
    return `$${price.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (price >= 0.01) {
    return `$${price.toFixed(4)}`;
  }
  return `$${price.toFixed(6)}`;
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
    <aside className="w-full lg:w-[248px] shrink-0 bg-[#131518] lg:border-r border-[#24272E] flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="h-11 px-3.5 border-b border-[#24272E] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold text-[#F3F4F6] tracking-tight">
            Инструменты
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[#5F6673]">
            {filteredAssets.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowFilter((prev) => !prev)}
            title="Фильтр по названию"
            aria-label="Фильтр инструментов"
            className={`min-h-[36px] min-w-[36px] lg:min-h-[28px] lg:min-w-[28px] flex items-center justify-center rounded-md transition-colors active:scale-95 ${
              showFilter || searchQuery
                ? "text-[#F59E0B] bg-[#1A1D22]"
                : "text-[#8E95A2] hover:text-[#F3F4F6] hover:bg-[#1A1D22]"
            }`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={loading}
              title="Обновить котировки"
              aria-label="Обновить котировки"
              className="min-h-[36px] min-w-[36px] lg:min-h-[28px] lg:min-w-[28px] flex items-center justify-center rounded-md text-[#8E95A2] hover:text-[#F3F4F6] hover:bg-[#1A1D22] transition-colors disabled:opacity-50 active:scale-95"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin text-[#F59E0B]" : ""}`}
              />
            </button>
          )}
        </div>
      </div>

      {/* Quick Filter Switch: All / Signals */}
      <div className="px-2.5 py-2 border-b border-[#24272E] bg-[#0C0D0F]/60 flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setFilterMode("all")}
          className={`flex-1 min-h-[36px] lg:min-h-[26px] rounded-md text-xs font-medium transition-colors active:scale-[0.98] ${
            filterMode === "all"
              ? "bg-[#1A1D22] text-[#F3F4F6] border border-[#323640]"
              : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
          }`}
        >
          Все
        </button>
        <button
          type="button"
          onClick={() => setFilterMode("signals")}
          className={`flex-1 min-h-[36px] lg:min-h-[26px] rounded-md text-xs font-medium transition-colors flex items-center justify-center gap-1.5 active:scale-[0.98] ${
            filterMode === "signals"
              ? "bg-[#F59E0B]/12 text-[#F59E0B] border border-[#F59E0B]/40"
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

      {/* Collapsible Search Input */}
      {(showFilter || searchQuery) && (
        <div className="p-2 border-b border-[#24272E] bg-[#0C0D0F] shrink-0">
          <div className="relative flex items-center">
            <Search className="h-3.5 w-3.5 text-[#5F6673] absolute left-2.5 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Найти пару..."
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              className="w-full bg-[#131518] border border-[#24272E] rounded-md pl-8 pr-2.5 py-2 lg:py-1.5 text-xs text-[#F3F4F6] placeholder-[#5F6673] focus:outline-none focus:border-[#F59E0B] transition-colors"
            />
          </div>
        </div>
      )}

      {/* Stale Data Notice */}
      {isStale && (
        <div className="px-3 py-1.5 bg-[#F59E0B]/10 border-b border-[#F59E0B]/25 text-[11px] text-[#FBBF24] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-1.5 truncate">
            <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
            <span className="truncate font-mono tabular-nums">
              {lastUpdated
                ? new Date(lastUpdated).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                : "Офлайн"}
            </span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="text-[11px] font-medium text-[#F59E0B] hover:text-[#FBBF24] underline shrink-0 ml-2"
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
          <div className="text-[11px] text-[#8E95A2] max-w-[180px] leading-relaxed">
            {error}
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-1 px-3 py-2 min-h-[40px] bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F] text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 active:scale-[0.98]"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Повторить</span>
            </button>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto divide-y divide-[#24272E]/70 terminal-panel-scroll pb-[env(safe-area-inset-bottom)]">
          {loading && assets.length === 0 ? (
            <div className="p-3 space-y-3">
              {[1, 2, 3, 4, 5, 6, 7].map((i) => (
                <div key={i} className="animate-pulse flex items-center justify-between py-1.5">
                  <div className="h-3.5 bg-[#1A1D22] rounded w-14" />
                  <div className="h-3.5 bg-[#1A1D22] rounded w-10" />
                  <div className="h-3.5 bg-[#1A1D22] rounded w-14" />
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
                  className="px-3 py-1.5 min-h-[36px] rounded-md text-xs font-medium bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/35 active:scale-[0.98]"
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
              const sparkStroke = isFlat
                ? "#5F6673"
                : isPositive
                ? "#10B981"
                : "#F43F5E";
              const points = buildSparklinePoints(asset);
              const stance = signalStatuses[asset.symbol];

              return (
                <button
                  key={asset.symbol}
                  type="button"
                  onClick={() => handleSelect(asset.symbol)}
                  className={`w-full text-left px-3 py-2.5 min-h-[56px] transition-colors flex items-center justify-between gap-2 border-l-2 active:bg-[#1A1D22] ${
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
                      <span className="text-[10px] text-[#5F6673]">/USDT</span>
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
                        {stance === "BUY" ? "LONG" : stance === "SHORT" ? "SHORT" : "WAIT"}
                      </span>
                    )}
                  </div>

                  {/* Mini SVG Sparkline */}
                  <svg
                    width="44"
                    height="18"
                    viewBox="0 0 44 18"
                    className="shrink-0 overflow-visible opacity-90"
                    aria-hidden="true"
                  >
                    <polyline
                      fill="none"
                      stroke={sparkStroke}
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={points}
                    />
                  </svg>

                  {/* Price & 24h change */}
                  <div className="text-right shrink-0 min-w-[60px]">
                    <div className="font-mono tabular-nums text-[12px] font-medium text-[#F3F4F6] leading-tight">
                      {formatPrice(asset.lastPrice)}
                    </div>
                    <div
                      className={`font-mono tabular-nums text-[10px] font-medium leading-tight mt-0.5 ${
                        isFlat
                          ? "text-[#8E95A2]"
                          : isPositive
                          ? "text-[#10B981]"
                          : "text-[#F43F5E]"
                      }`}
                    >
                      {isPositive ? "+" : ""}
                      {asset.change24h.toFixed(1)}%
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
