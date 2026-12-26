"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { BacktestView } from "@/components/backtest/BacktestView";
import { AutoBotsView, BotStrategy } from "@/components/bots/AutoBotsView";
import { AiPilotView } from "@/components/ai-pilot/AiPilotView";
import { ComparisonView } from "@/components/comparison/ComparisonView";
import { LearnView } from "@/components/learn/LearnView";
import { Header, NavTab } from "@/components/layout/Header";
import { MLLabView } from "@/components/ml-lab/MLLabView";
import { CommandPalette } from "@/components/terminal/CommandPalette";
import { SignalDossier } from "@/components/terminal/SignalDossier";
import { LiveCandleTick, TradingViewChart } from "@/components/terminal/TradingViewChart";
import { Watchlist } from "@/components/terminal/Watchlist";
import { WatchlistAsset } from "@/core/data/market-feed";
import { Candle, MarketContextData, Timeframe, TradingSignal } from "@/core/types";
import { adminFetch } from "@/lib/admin-fetch";

type StanceMap = Record<string, "BUY" | "SHORT" | "WAIT" | "AVOID">;

export default function TerminalPage() {
  const [activeTab, setActiveTab] = useState<NavTab>("terminal");
  const [activeBotStrategy, setActiveBotStrategy] = useState<BotStrategy>("cross20");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab");
    const symbolParam = params.get("symbol")?.toUpperCase();
    if (symbolParam && /^[A-Z0-9]{5,20}$/.test(symbolParam)) {
      setSelectedSymbol(symbolParam);
    }
    if (
      tabParam === "terminal" ||
      tabParam === "ai-pilot" ||
      tabParam === "comparison" ||
      tabParam === "learn" ||
      tabParam === "backtest" ||
      tabParam === "ml-lab"
    ) {
      setActiveTab(tabParam);
    } else if (tabParam === "bots" || tabParam === "cross20" || tabParam === "shorts") {
      setActiveTab("bots");
      setActiveBotStrategy(tabParam === "shorts" ? "shorts" : "cross20");
    } else if (tabParam === "paper") {
      setActiveTab("bots");
      setActiveBotStrategy("model-d");
    } else if (tabParam === "breakout-paper") {
      setActiveTab("bots");
      setActiveBotStrategy("breakout");
    }
  }, []);

  const [navigationReady, setNavigationReady] = useState(false);
  useEffect(() => setNavigationReady(true), []);
  useEffect(() => {
    if (!navigationReady) return;
    const url = new URL(window.location.href);
    const botTabs = {"model-d":"paper", breakout:"breakout-paper", cross20:"cross20", shorts:"shorts"};
    const tab = activeTab === "bots" ? botTabs[activeBotStrategy] : activeTab;
    if (tab === "terminal") url.searchParams.delete("tab");
    else url.searchParams.set("tab", tab);
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }, [navigationReady, activeTab, activeBotStrategy]);

  const [selectedSymbol, setSelectedSymbol] = useState("BTCUSDT");
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [mobileSection, setMobileSection] = useState<"chart" | "watchlist" | "signal">("chart");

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

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isChartExpanded, setIsChartExpanded] = useState(false);
  const [isMobileSheetExpanded, setIsMobileSheetExpanded] = useState(false);

  const lastWatchlistTickRef = useRef<number>(0);

  // Global Keyboard Shortcuts (1-4 timeframe, ⌘K search toggle, Escape close overlays)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
        return;
      }

      const activeTag = (document.activeElement?.tagName || "").toLowerCase();
      const isInputActive =
        activeTag === "input" || activeTag === "textarea" || activeTag === "select";

      if (e.key === "Escape") {
        setIsSearchOpen(false);
        setIsMobileSheetExpanded(false);
        return;
      }

      if (isInputActive || activeTab !== "terminal") return;

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "1") {
        setTimeframe("15m");
      } else if (e.key === "2") {
        setTimeframe("1h");
      } else if (e.key === "3") {
        setTimeframe("4h");
      } else if (e.key === "4") {
        setTimeframe("1d");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeTab]);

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
          if (prev.length > 0) {
            setIsWatchlistStale(true);
          }
          return prev;
        });
      }
    } catch (err: any) {
      console.error("Market overview error:", err);
      const errorMsg = err.message || "Ошибка подключения к рыночному шлюзу";
      setWatchlistError(errorMsg);
      setWatchlist((prev) => {
        if (prev.length > 0) {
          setIsWatchlistStale(true);
        }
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

  // Lightly prefetch signal statuses for top pairs so watchlist shows real badges immediately
  useEffect(() => {
    let active = true;
    const topPairs = ["ETHUSDT", "SOLUSDT", "BNBUSDT"];
    topPairs.forEach((sym) => {
      fetch(`/api/signal?symbol=${sym}`)
        .then((res) => res.json())
        .then((data) => {
          if (active && data.success && data.signal?.stance) {
            setSignalStatuses((prev) =>
              prev[sym] === data.signal.stance
                ? prev
                : { ...prev, [sym]: data.signal.stance }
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
      if (data.success && Array.isArray(data.candles) && data.candles.length > 0) {
        setLoadedSeries(symbol + tf);
        setCandles(data.candles);
        setCandlesError(null);
      } else {
        setCandlesError(data.error || "Не удалось загрузить свечные котировки");
      }
    } catch (err: any) {
      if (id !== candleRequest.current) return;
      console.error("Candles fetch error:", err);
      setCandlesError(err.message || "Сетевая ошибка при получении свечей");
    } finally {
      if (id === candleRequest.current) setLoadingCandles(false);
    }
  }, []);

  // Real-time Binance WebSocket streaming for live chart candle, header price, and watchlist row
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
                    item.symbol === selectedSymbol
                      ? { ...item, lastPrice: currentPrice }
                      : item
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

  // 3. Fetch Signal & AI Thesis
  const fetchSignal = useCallback(async (symbol: string) => {
    const id = ++signalRequest.current;
    setSignal(null);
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
      console.error("Signal fetch error:", err);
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
    return () => { clearInterval(timer); requests.current++; };
  }, [navigationReady, activeTab, selectedSymbol, timeframe, fetchCandles]);

  useEffect(() => {
    if (!navigationReady || activeTab !== "terminal") return;
    void fetchSignal(selectedSymbol);
    const requests = signalRequest;
    return () => { requests.current++; };
  }, [navigationReady, activeTab, selectedSymbol, fetchSignal]);

  const handleSelectSymbol = (symbol: string) => {
    setSelectedSymbol(symbol);
    setMobileSection("chart");
  };

  const selectedAsset = useMemo(
    () => watchlist.find((a) => a.symbol === selectedSymbol),
    [watchlist, selectedSymbol]
  );

  const chartCandles = loadedSeries === selectedSymbol + timeframe ? candles : [];
  const chartTick = liveTick?.symbol === selectedSymbol && liveTick.timeframe === timeframe &&
    liveTick.time >= (chartCandles.at(-1)?.timestamp ?? 0) / 1000 ? liveTick : null;
  const chartPrice = chartTick?.close ?? chartCandles.at(-1)?.close;

  // Handle Deploying Paper Trade
  const handleDeployPaperTrade = async (riskPct: number, orderType: "MARKET" | "LIMIT") => {
    if (!signal || signal.asset.replace("/", "") !== selectedSymbol || !["BUY","SHORT"].includes(signal.stance)) return;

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
        toast.success(
          `Демо-ордер открыт: ${signal.asset} по $${data.position.entryPrice.toLocaleString()} (риск ${riskPct}%).`
        );
        setActiveBotStrategy("model-d");
        setActiveTab("bots");
      } else {
        toast.error(data.error || "Не удалось открыть демо-позицию.");
      }
    } catch (err: any) {
      toast.error(err.message || "Ошибка отправки демо-ордера");
    }
  };

  return (
    <div className="h-screen h-[100dvh] bg-[#0C0D0F] flex flex-col font-sans overflow-hidden">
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
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Mobile Section Switcher (< 1024px) */}
            <div className="flex lg:hidden bg-[#0C0D0F] border-b border-[#24272E] p-2 gap-1.5 shrink-0 z-10">
              {(
                [
                  { id: "chart", label: "График" },
                  {
                    id: "watchlist",
                    label: `Инструменты${watchlist.length > 0 ? ` (${watchlist.length})` : ""}`,
                  },
                  { id: "signal", label: "Сигнал" },
                ] as const
              ).map(({ id, label }) => {
                const isActive = mobileSection === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMobileSection(id)}
                    className={`flex-1 py-2 px-1 sm:px-2.5 min-h-[44px] rounded-md text-xs font-medium flex items-center justify-center transition-colors whitespace-nowrap active:scale-[0.98] ${
                      isActive
                        ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40"
                        : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent hover:bg-[#131518]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* 3-Column Swiss Grid Workspace (>= 1024px) */}
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row w-full overflow-hidden">
              {/* Left Watchlist */}
              <div
                className={`h-full min-h-0 ${
                  mobileSection === "watchlist" ? "flex flex-col flex-1" : "hidden"
                } ${isChartExpanded ? "lg:hidden" : "lg:flex lg:flex-none lg:w-[248px]"} shrink-0`}
              >
                <Watchlist
                  assets={chartPrice && !candlesError ? watchlist.map(asset =>
                    asset.symbol === selectedSymbol ? {...asset, lastPrice:chartPrice} : asset
                  ) : watchlist}
                  selectedSymbol={selectedSymbol}
                  onSelectSymbol={handleSelectSymbol}
                  signalStatuses={signalStatuses}
                  loading={loadingMarket}
                  isStale={isWatchlistStale}
                  lastUpdated={lastMarketUpdate}
                  error={watchlistError}
                  onRetry={fetchMarketOverview}
                />
              </div>

              {/* Center Candlestick Chart */}
              <div
                className={`h-full min-h-0 ${
                  mobileSection === "chart" ? "flex flex-col flex-1" : "hidden"
                } lg:flex lg:flex-1 min-w-0`}
              >
                <TradingViewChart
                  key={selectedSymbol + timeframe}
                  symbol={selectedSymbol}
                  timeframe={timeframe}
                  onTimeframeChange={setTimeframe}
                  candles={chartCandles}
                  liveTick={chartTick}
                  signal={signal?.asset.replace("/", "") === selectedSymbol ? signal : null}
                  change24h={selectedAsset?.lastPrice ? selectedAsset.change24h : undefined}
                  loading={loadingCandles || (!candlesError && !chartCandles.length)}
                  error={candlesError}
                  onRetry={() => fetchCandles(selectedSymbol, timeframe)}
                  isExpanded={isChartExpanded}
                  onToggleExpand={() => setIsChartExpanded((prev) => !prev)}
                />
              </div>

              {/* Right Execution Panel */}
              <div
                className={`h-full min-h-0 ${
                  mobileSection === "signal" ? "flex flex-col flex-1" : "hidden"
                } ${isChartExpanded ? "lg:hidden" : "lg:flex lg:flex-none lg:w-[340px]"} shrink-0`}
              >
                <SignalDossier
                  key={selectedSymbol}
                  signal={signal?.asset.replace("/", "") === selectedSymbol ? signal : null}
                  loading={loadingSignal}
                  error={signalError}
                  onRetry={() => fetchSignal(selectedSymbol)}
                  onDeployPaperTrade={handleDeployPaperTrade}
                  isExpanded={isMobileSheetExpanded}
                  onToggleExpand={() => setIsMobileSheetExpanded((prev) => !prev)}
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === "ai-pilot" && <AiPilotView />}

        {activeTab === "bots" && (
          <AutoBotsView
            strategy={activeBotStrategy}
            onStrategyChange={setActiveBotStrategy}
            watchlist={watchlist}
            marketTime={isWatchlistStale ? null : lastMarketUpdate}
          />
        )}

        {activeTab === "comparison" && <ComparisonView />}

        {activeTab === "backtest" && <BacktestView initialSymbol={selectedSymbol} />}

        {activeTab === "ml-lab" && <MLLabView />}

        {activeTab === "learn" && <LearnView />}
      </main>

      {/* ⌘K Command Palette */}
      <CommandPalette
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectSymbol={(sym) => {
          setSelectedSymbol(sym);
          setActiveTab("terminal");
          setMobileSection("chart");
          setIsSearchOpen(false);
        }}
      />
    </div>
  );
}
