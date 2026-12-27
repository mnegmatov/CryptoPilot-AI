"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AutoBotsView, BotView } from "@/components/bots/AutoBotsView";
import { Header, NavTab } from "@/components/layout/Header";
import { MobileBottomNav } from "@/components/layout/MobileBottomNav";
import { LearnView } from "@/components/learn/LearnView";
import { ResearchHubView, ResearchTab } from "@/components/research/ResearchHubView";
import { CommandPalette } from "@/components/terminal/CommandPalette";
import { SignalDossier } from "@/components/terminal/SignalDossier";
import { LiveCandleTick, TradingViewChart } from "@/components/terminal/TradingViewChart";
import { Watchlist } from "@/components/terminal/Watchlist";
import { WatchlistAsset } from "@/core/data/market-feed";
import { Candle, MarketContextData, Timeframe, TradingSignal } from "@/core/types";
import { adminFetch } from "@/lib/admin-fetch";

type StanceMap = Record<string, "BUY" | "SHORT" | "WAIT" | "AVOID">;

const BOT_TAB_PARAM: Record<BotView, string> = {
  overview: "comparison",
  "ai-pilot": "ai-pilot",
  cross20: "cross20",
  breakout: "breakout-paper",
  "model-d": "paper",
  shorts: "shorts",
};

export default function TerminalPage() {
  const [activeTab, setActiveTab] = useState<NavTab>("terminal");
  const [activeBotView, setActiveBotView] = useState<BotView>("overview");
  const [activeResearchTab, setActiveResearchTab] = useState<ResearchTab>("backtest");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab");
    const symbolParam = params.get("symbol")?.toUpperCase();
    if (symbolParam && /^[A-Z0-9]{5,20}$/.test(symbolParam)) {
      setSelectedSymbol(symbolParam);
    }
    if (tabParam === "terminal" || !tabParam) {
      setActiveTab("terminal");
    } else if (tabParam === "comparison" || tabParam === "bots") {
      setActiveTab("bots");
      setActiveBotView("overview");
    } else if (tabParam === "ai-pilot") {
      setActiveTab("bots");
      setActiveBotView("ai-pilot");
    } else if (tabParam === "cross20") {
      setActiveTab("bots");
      setActiveBotView("cross20");
    } else if (tabParam === "shorts") {
      setActiveTab("bots");
      setActiveBotView("shorts");
    } else if (tabParam === "paper") {
      setActiveTab("bots");
      setActiveBotView("model-d");
    } else if (tabParam === "breakout-paper") {
      setActiveTab("bots");
      setActiveBotView("breakout");
    } else if (tabParam === "backtest" || tabParam === "research") {
      setActiveTab("research");
      setActiveResearchTab("backtest");
    } else if (tabParam === "ml-lab") {
      setActiveTab("research");
      setActiveResearchTab("ml-lab");
    } else if (tabParam === "learn") {
      setActiveTab("learn");
    }
  }, []);

  const [navigationReady, setNavigationReady] = useState(false);
  useEffect(() => setNavigationReady(true), []);
  useEffect(() => {
    if (!navigationReady) return;
    const url = new URL(window.location.href);
    const tab =
      activeTab === "bots"
        ? BOT_TAB_PARAM[activeBotView]
        : activeTab === "research"
          ? activeResearchTab
          : activeTab;
    if (tab === "terminal") url.searchParams.delete("tab");
    else url.searchParams.set("tab", tab);
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }, [navigationReady, activeTab, activeBotView, activeResearchTab]);

  const [selectedSymbol, setSelectedSymbol] = useState("BTCUSDT");
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");

  const [watchlist, setWatchlist] = useState<WatchlistAsset[]>([]);
  const [marketContext, setMarketContext] = useState<MarketContextData | null>(null);
  const [loadingMarket, setLoadingMarket] = useState(true);
  const [watchlistError, setWatchlistError] = useState<string | null>(null);
  const [isWatchlistStale, setIsWatchlistStale] = useState(false);
  const [lastMarketUpdate, setLastMarketUpdate] = useState<number | null>(null);

  const [loadedSeries, setLoadedSeries] = useState("");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loadingCandles, setLoadingCandles] = useState(true);
  const [candlesError, setCandlesError] = useState<string | null>(null);
  const [liveTick, setLiveTick] = useState<LiveCandleTick | null>(null);

  const [signal, setSignal] = useState<TradingSignal | null>(null);
  const [loadingSignal, setLoadingSignal] = useState(true);
  const [signalError, setSignalError] = useState<string | null>(null);
  const [signalStatuses, setSignalStatuses] = useState<StanceMap>({});
  const [paperEquity, setPaperEquity] = useState<number>(10000);

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isChartExpanded, setIsChartExpanded] = useState(false);
  const [isMobileWatchlistOpen, setIsMobileWatchlistOpen] = useState(false);
  const [isMobileSheetExpanded, setIsMobileSheetExpanded] = useState(false);

  const lastWatchlistTickRef = useRef<number>(0);

  const fetchPaperEquity = useCallback(async () => {
    try {
      const res = await fetch("/api/paper", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && typeof data.account?.equity === "number" && data.account.equity >= 100) {
        setPaperEquity(data.account.equity);
      }
    } catch {
      // Fallback to $10,000 quietly
    }
  }, []);

  useEffect(() => {
    void fetchPaperEquity();
  }, [fetchPaperEquity]);

  // Global Keyboard Shortcuts (1-4 timeframe, ⌘K search toggle, Escape close overlays/focus)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
        return;
      }

      if (e.key === "Escape") {
        if (isSearchOpen) setIsSearchOpen(false);
        else if (isMobileWatchlistOpen) setIsMobileWatchlistOpen(false);
        else if (isMobileSheetExpanded) setIsMobileSheetExpanded(false);
        else if (isChartExpanded && !document.querySelector('[role="dialog"]')) {
          setIsChartExpanded(false);
        }
        return;
      }

      const activeTag = (document.activeElement?.tagName || "").toLowerCase();
      const isInputActive =
        activeTag === "input" || activeTag === "textarea" || activeTag === "select";
      const hasDialogOpen = Boolean(document.querySelector('[role="dialog"]'));

      if (
        isInputActive ||
        hasDialogOpen ||
        isSearchOpen ||
        isMobileWatchlistOpen ||
        activeTab !== "terminal"
      ) {
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "1") setTimeframe("15m");
      else if (e.key === "2") setTimeframe("1h");
      else if (e.key === "3") setTimeframe("4h");
      else if (e.key === "4") setTimeframe("1d");
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTab, isSearchOpen, isMobileWatchlistOpen, isMobileSheetExpanded, isChartExpanded]);

  // 1. Fetch Watchlist & Market Context
  const fetchMarketOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/market");
      const data = await res.json();
      if (data.success && Array.isArray(data.watchlist) && data.watchlist.length > 0) {
        setWatchlist(data.watchlist);
        if (data.context) {
          setMarketContext(data.context);
        }
        setIsWatchlistStale(false);
        setWatchlistError(null);
        setLastMarketUpdate(Date.now());
      } else {
        const errorMsg = data.error || "Не удалось загрузить рыночные данные";
        setWatchlistError(errorMsg);
        setWatchlist((prev) => {
          if (prev.length > 0) setIsWatchlistStale(true);
          return prev;
        });
      }
    } catch (err: any) {
      const errorMsg = err.message || "Ошибка подключения к рыночному шлюзу";
      setWatchlistError(errorMsg);
      setWatchlist((prev) => {
        if (prev.length > 0) setIsWatchlistStale(true);
        return prev;
      });
    } finally {
      setLoadingMarket(false);
    }
  }, []);

  useEffect(() => {
    fetchMarketOverview();
    const interval = setInterval(fetchMarketOverview, 15000);
    return () => clearInterval(interval);
  }, [fetchMarketOverview]);

  // Lightly prefetch signal statuses for top pairs
  useEffect(() => {
    let active = true;
    const topPairs = ["ETHUSDT", "SOLUSDT", "BNBUSDT"];
    topPairs.forEach((sym) => {
      fetch(`/api/signal?symbol=${sym}`)
        .then((res) => res.json())
        .then((data) => {
          if (active && data.success && data.signal?.stance) {
            setSignalStatuses((prev) =>
              prev[sym] === data.signal.stance ? prev : { ...prev, [sym]: data.signal.stance }
            );
          }
        })
        .catch(() => {});
    });
    return () => {
      active = false;
    };
  }, []);

  const candleRequest = useRef(0);
  const signalRequest = useRef(0);

  // 2. Fetch Candlesticks
  const fetchCandles = useCallback(async (symbol: string, tf: Timeframe, quiet = false) => {
    const id = ++candleRequest.current;
    if (!quiet) {
      setLoadingCandles(true);
      setCandles([]);
    }
    setCandlesError(null);
    setLiveTick(null);
    try {
      const res = await fetch(`/api/candles?symbol=${symbol}&timeframe=${tf}&limit=180`);
      const data = await res.json();
      if (id !== candleRequest.current) return;
      if (data.success && Array.isArray(data.candles)) {
        setLoadedSeries(symbol + tf);
        setCandles(data.candles);
        setCandlesError(null);
      } else {
        setCandlesError(data.error || "Не удалось загрузить свечные котировки");
      }
    } catch (err: any) {
      if (id !== candleRequest.current) return;
      setCandlesError(err.message || "Сетевая ошибка при получении свечей");
    } finally {
      if (id === candleRequest.current) setLoadingCandles(false);
    }
  }, []);

  // Real-time Binance WebSocket streaming
  useEffect(() => {
    if (!navigationReady || activeTab !== "terminal") return;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempts = 0;
    const maxReconnectAttempts = 10;
    let isMounted = true;

    const formatted = selectedSymbol.toLowerCase().replace(/[^a-z0-9]/g, "");

    const connect = () => {
      if (!isMounted) return;
      try {
        const socket = new WebSocket(
          `wss://stream.binance.com:9443/ws/${formatted}@kline_${timeframe}`
        );
        ws = socket;

        socket.onopen = () => {
          reconnectAttempts = 0;
        };

        socket.onmessage = (event) => {
          if (!isMounted) return;
          try {
            const message = JSON.parse(event.data);
            if (message && message.k) {
              const k = message.k;
              const currentPrice = parseFloat(k.c);
              if (!Number.isFinite(currentPrice) || currentPrice <= 0) return;

              setLiveTick({
                symbol: selectedSymbol,
                timeframe,
                time: Math.floor(Number(k.t) / 1000),
                open: parseFloat(k.o),
                high: parseFloat(k.h),
                low: parseFloat(k.l),
                close: currentPrice,
                volume: parseFloat(k.v),
              });

              const now = Date.now();
              if (now - lastWatchlistTickRef.current >= 1000) {
                lastWatchlistTickRef.current = now;
                setWatchlist((prev) =>
                  prev.map((item) =>
                    item.symbol === selectedSymbol ? { ...item, lastPrice: currentPrice } : item
                  )
                );
              }
            }
          } catch {
            // Ignore parse errors
          }
        };

        socket.onerror = () => {
          socket.close();
        };

        socket.onclose = () => {
          if (!isMounted || reconnectAttempts >= maxReconnectAttempts) return;
          const delay = Math.min(1000 * Math.pow(1.5, reconnectAttempts), 15000);
          reconnectAttempts += 1;
          reconnectTimer = setTimeout(connect, delay);
        };
      } catch {
        // Graceful fallback to REST polling
      }
    };

    connect();

    return () => {
      isMounted = false;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      }
    };
  }, [navigationReady, activeTab, selectedSymbol, timeframe]);

  // 3. Fetch Signal & AI Thesis (keep existing signal for same symbol while refreshing)
  const fetchSignal = useCallback(async (symbol: string, preserveExisting = false) => {
    const id = ++signalRequest.current;
    if (!preserveExisting) setSignal(null);
    setLoadingSignal(true);
    setSignalError(null);
    try {
      const res = await fetch(`/api/signal?symbol=${symbol}`);
      const data = await res.json();
      if (id !== signalRequest.current) return;
      if (data.success && data.signal) {
        setSignal(data.signal);
        setSignalError(null);
        setSignalStatuses((prev) => ({ ...prev, [symbol]: data.signal.stance }));
      } else {
        setSignalError(data.error || "Не удалось рассчитать сетап");
      }
    } catch (err: any) {
      if (id !== signalRequest.current) return;
      setSignalError(err.message || "Ошибка соединения с генератором сигналов");
    } finally {
      if (id === signalRequest.current) setLoadingSignal(false);
    }
  }, []);

  useEffect(() => {
    if (!navigationReady || activeTab !== "terminal") return;
    fetchCandles(selectedSymbol, timeframe);
    const timer = setInterval(() => {
      if (!document.hidden && Date.now() - lastWatchlistTickRef.current > 15000) {
        void fetchCandles(selectedSymbol, timeframe, true);
      }
    }, 30000);
    const requests = candleRequest;
    return () => {
      clearInterval(timer);
      requests.current++;
    };
  }, [navigationReady, activeTab, selectedSymbol, timeframe, fetchCandles]);

  useEffect(() => {
    if (!navigationReady || activeTab !== "terminal") return;
    void fetchSignal(selectedSymbol, false);
    const requests = signalRequest;
    return () => {
      requests.current++;
    };
  }, [navigationReady, activeTab, selectedSymbol, fetchSignal]);

  const handleSelectSymbol = (symbol: string) => {
    setSelectedSymbol(symbol);
    setIsMobileWatchlistOpen(false);
  };

  const selectedAsset = useMemo(
    () => watchlist.find((a) => a.symbol === selectedSymbol),
    [watchlist, selectedSymbol]
  );

  const chartCandles = loadedSeries === selectedSymbol + timeframe ? candles : [];
  const chartTick =
    liveTick?.symbol === selectedSymbol &&
    liveTick.timeframe === timeframe &&
    liveTick.time >= (chartCandles.at(-1)?.timestamp ?? 0) / 1000
      ? liveTick
      : null;
  const chartPrice = chartTick?.close ?? chartCandles.at(-1)?.close;

  // Handle Deploying Paper Trade (stays in Terminal with action button to open position)
  const handleDeployPaperTrade = async (
    riskPct: number,
    orderType: "MARKET" | "LIMIT"
  ): Promise<boolean> => {
    if (
      !signal ||
      signal.asset.replace("/", "") !== selectedSymbol ||
      !["BUY", "SHORT"].includes(signal.stance)
    ) {
      return false;
    }

    try {
      const res = await adminFetch("/api/paper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "OPEN",
          signal,
          riskPercentage: riskPct,
          orderType,
        }),
      });

      const data = await res.json();
      if (data.success) {
        if (typeof data.account?.equity === "number" && data.account.equity >= 100) {
          setPaperEquity(data.account.equity);
        } else {
          void fetchPaperEquity();
        }
        toast.success(
          `Демо-ордер открыт: ${signal.asset} по $${data.position.entryPrice.toLocaleString("ru-RU")} (риск ${riskPct}%).`,
          {
            action: {
              label: "Открыть позицию →",
              onClick: () => {
                setActiveBotView("model-d");
                setActiveTab("bots");
              },
            },
          }
        );
        return true;
      }
      toast.error(data.error || "Не удалось открыть демо-позицию.");
      return false;
    } catch (err: any) {
      toast.error(err.message || "Ошибка отправки демо-ордера");
      return false;
    }
  };

  const watchlistProps = {
    assets:
      chartPrice && !candlesError
        ? watchlist.map((asset) =>
            asset.symbol === selectedSymbol ? { ...asset, lastPrice: chartPrice } : asset
          )
        : watchlist,
    selectedSymbol,
    onSelectSymbol: handleSelectSymbol,
    signalStatuses,
    loading: loadingMarket,
    isStale: isWatchlistStale,
    lastUpdated: lastMarketUpdate,
    error: watchlistError,
    onRetry: fetchMarketOverview,
  };

  const activeSignal = signal?.asset.replace("/", "") === selectedSymbol ? signal : null;

  return (
    <div className="fixed inset-0 bg-[#0C0D0F] flex flex-col font-sans overflow-hidden">
      {/* Unified Carbon Top Bar */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        context={marketContext}
        onOpenSearch={() => setIsSearchOpen(true)}
      />

      {/* Main View Router */}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeTab === "terminal" && (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row w-full overflow-hidden">
            {/* Desktop Left Watchlist */}
            <div
              className={`hidden h-full min-h-0 ${
                isChartExpanded ? "lg:hidden" : "lg:flex lg:flex-none lg:w-[252px]"
              } shrink-0`}
            >
              <Watchlist {...watchlistProps} />
            </div>

            {/* Center Candlestick Chart (always visible on mobile & desktop!) */}
            <div className="flex-1 min-h-0 flex flex-col min-w-0 overflow-hidden">
              <TradingViewChart
                key={selectedSymbol + timeframe}
                symbol={selectedSymbol}
                timeframe={timeframe}
                onTimeframeChange={setTimeframe}
                candles={chartCandles}
                liveTick={chartTick}
                signal={activeSignal}
                change24h={selectedAsset?.lastPrice ? selectedAsset.change24h : undefined}
                loading={loadingCandles}
                error={candlesError}
                onRetry={() => fetchCandles(selectedSymbol, timeframe)}
                onOpenMobileWatchlist={() => setIsMobileWatchlistOpen(true)}
                isExpanded={isChartExpanded}
                onToggleExpand={() => setIsChartExpanded((prev) => !prev)}
              />
            </div>

            {/* Desktop Right Signal Dossier */}
            <div
              className={`hidden h-full min-h-0 ${
                isChartExpanded ? "lg:hidden" : "lg:flex lg:flex-none lg:w-[344px]"
              } shrink-0`}
            >
              <SignalDossier
                key={`desktop-${selectedSymbol}`}
                signal={activeSignal}
                accountEquity={paperEquity}
                loading={loadingSignal}
                error={signalError}
                onRetry={() => fetchSignal(selectedSymbol, Boolean(activeSignal))}
                onDeployPaperTrade={handleDeployPaperTrade}
              />
            </div>

            {/* Mobile Signal Peek Bar / Expandable Bottom Sheet (< lg) */}
            <div className="lg:hidden shrink-0">
              <SignalDossier
                key={`mobile-${selectedSymbol}`}
                signal={activeSignal}
                accountEquity={paperEquity}
                loading={loadingSignal}
                error={signalError}
                onRetry={() => fetchSignal(selectedSymbol, Boolean(activeSignal))}
                onDeployPaperTrade={handleDeployPaperTrade}
                isMobileSheet
                isExpanded={isMobileSheetExpanded}
                onToggleExpand={() => setIsMobileSheetExpanded((prev) => !prev)}
              />
            </div>

            {/* Mobile Slide-Over Watchlist Drawer (< lg) */}
            {isMobileWatchlistOpen && (
              <div className="fixed inset-0 z-50 lg:hidden flex">
                <div
                  className="absolute inset-0 bg-black/65 backdrop-blur-[1px]"
                  onClick={() => setIsMobileWatchlistOpen(false)}
                />
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Выбор торговой пары"
                  className="relative z-10 w-[86vw] max-w-[320px] h-full bg-[#131518] border-r border-[#323640] shadow-2xl flex flex-col"
                >
                  <Watchlist
                    {...watchlistProps}
                    onCloseMobileDrawer={() => setIsMobileWatchlistOpen(false)}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === "bots" && (
          <AutoBotsView
            view={activeBotView}
            onViewChange={setActiveBotView}
            watchlist={watchlist}
            marketTime={isWatchlistStale ? null : lastMarketUpdate}
          />
        )}

        {activeTab === "research" && (
          <ResearchHubView
            activeTab={activeResearchTab}
            onTabChange={setActiveResearchTab}
            initialSymbol={selectedSymbol}
          />
        )}

        {activeTab === "learn" && (
          <LearnView
            onNavigateBot={(botView) => {
              setActiveBotView(botView);
              setActiveTab("bots");
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar (< md) */}
      <MobileBottomNav activeTab={activeTab} setActiveTab={setActiveTab} />

      {/* ⌘K / Ctrl+K Command Palette */}
      <CommandPalette
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        watchlist={watchlist}
        signalStatuses={signalStatuses}
        onSelectSymbol={(sym) => {
          setSelectedSymbol(sym);
          setActiveTab("terminal");
          setIsSearchOpen(false);
        }}
        onNavigate={({ tab, botView, researchTab }) => {
          setActiveTab(tab);
          if (botView) setActiveBotView(botView);
          if (researchTab) setActiveResearchTab(researchTab);
          setIsSearchOpen(false);
        }}
      />
    </div>
  );
}
