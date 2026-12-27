"use client";

import React, { useEffect, useRef } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
} from "lucide-react";
import {
  ColorType,
  createChart,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  LineStyle,
} from "lightweight-charts";
import { Candle, Timeframe, TradingSignal } from "@/core/types";
import { formatQuote, quotePrecision } from "@/lib/quote";

export interface LiveCandleTick {
  symbol: string;
  timeframe: Timeframe;
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface TradingViewChartProps {
  symbol: string;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  candles: Candle[];
  liveTick?: LiveCandleTick | null;
  signal: TradingSignal | null;
  change24h?: number;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  onOpenMobileWatchlist?: () => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

const TF_LABELS: Record<Timeframe, string> = {
  "15m": "15м",
  "1h": "1ч",
  "4h": "4ч",
  "1d": "1д",
};

const TF_HOTKEYS: Record<Timeframe, string> = {
  "15m": "1",
  "1h": "2",
  "4h": "3",
  "1d": "4",
};

export const TradingViewChart: React.FC<TradingViewChartProps> = ({
  symbol,
  timeframe,
  onTimeframeChange,
  candles,
  liveTick,
  signal,
  change24h,
  loading,
  error,
  onRetry,
  onOpenMobileWatchlist,
  isExpanded = false,
  onToggleExpand,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const fitted = useRef(false);
  const lastCandleTimeRef = useRef<number>(0);

  useEffect(() => {
    if (!chartContainerRef.current) return;

    const container = chartContainerRef.current;
    const initialWidth = container.clientWidth || (wrapperRef.current?.clientWidth ?? 600);
    const initialHeight = container.clientHeight || (wrapperRef.current?.clientHeight ?? 400);

    const chart = createChart(container, {
      width: Math.max(initialWidth, 100),
      height: Math.max(initialHeight, 100),
      layout: {
        background: { type: ColorType.Solid, color: "#0C0D0F" },
        textColor: "#8E95A2",
        fontSize: 11,
        fontFamily: "var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, monospace",
      },
      grid: {
        vertLines: { color: "#17191E" },
        horzLines: { color: "#17191E" },
      },
      crosshair: {
        vertLine: { color: "#323640", width: 1, style: LineStyle.Dashed },
        horzLine: { color: "#323640", width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: "#24272E",
        scaleMargins: {
          top: 0.12,
          bottom: 0.22,
        },
      },
      timeScale: {
        borderColor: "#24272E",
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#10B981",
      downColor: "#F43F5E",
      borderVisible: false,
      wickUpColor: "#10B981",
      wickDownColor: "#F43F5E",
    });

    const volumeSeries = chart.addHistogramSeries({
      color: "#24272E",
      priceFormat: { type: "volume" },
      priceScaleId: "",
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.82,
        bottom: 0,
      },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    const targetElement = wrapperRef.current || container;
    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries[0] || !chartRef.current) return;
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) {
        chartRef.current.applyOptions({ width, height });
      }
    });

    resizeObserver.observe(targetElement);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      priceLinesRef.current = [];
      lastCandleTimeRef.current = 0;
    };
  }, []);

  // Load historical candles
  useEffect(() => {
    if (!candleSeriesRef.current || !volumeSeriesRef.current || candles.length === 0) return;

    const precision = quotePrecision(candles.at(-1)!.close);
    candleSeriesRef.current.applyOptions({
      priceFormat: { type: "price", precision, minMove: 10 ** -precision },
    });
    const formattedCandles = candles.map((c) => ({
      time: Math.floor(c.timestamp / 1000) as any,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    const formattedVolume = candles.map((c) => ({
      time: Math.floor(c.timestamp / 1000) as any,
      value: c.volume,
      color:
        c.close >= c.open
          ? "rgba(16, 185, 129, 0.22)"
          : "rgba(244, 63, 94, 0.22)",
    }));

    candleSeriesRef.current.setData(formattedCandles);
    volumeSeriesRef.current.setData(formattedVolume);
    lastCandleTimeRef.current = Number(formattedCandles[formattedCandles.length - 1].time);
    if (!fitted.current) {
      chartRef.current?.timeScale().fitContent();
      fitted.current = true;
    }
  }, [candles]);

  // Signal overlays & price lines
  useEffect(() => {
    if (!candleSeriesRef.current) return;

    if (priceLinesRef.current.length > 0 && candleSeriesRef.current) {
      priceLinesRef.current.forEach((pl) => {
        try {
          candleSeriesRef.current?.removePriceLine(pl);
        } catch {}
      });
      priceLinesRef.current = [];
    }

    candleSeriesRef.current.setMarkers([]);
    if (signal && (signal.stance === "BUY" || signal.stance === "SHORT") && chartRef.current) {
      const markers: any[] = [];
      const formattedEntry = formatQuote(signal.entryRange.ideal);
      if (signal.stance === "BUY") {
        markers.push({
          time: Math.floor(signal.timestamp / 1000),
          position: "belowBar",
          color: "#F59E0B",
          shape: "arrowUp",
          text: `LONG ${formattedEntry}`,
        });
      } else if (signal.stance === "SHORT") {
        markers.push({
          time: Math.floor(signal.timestamp / 1000),
          position: "aboveBar",
          color: "#F43F5E",
          shape: "arrowDown",
          text: `SHORT ${formattedEntry}`,
        });
      }
      candleSeriesRef.current.setMarkers(markers);

      if (signal.entryRange && signal.entryRange.ideal > 0) {
        const entryLine = candleSeriesRef.current.createPriceLine({
          price: signal.entryRange.ideal,
          color: "#F59E0B",
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: "ВХОД",
        });
        priceLinesRef.current.push(entryLine);
      }

      if (signal.stopLoss && signal.stopLoss > 0) {
        const slLine = candleSeriesRef.current.createPriceLine({
          price: signal.stopLoss,
          color: "#F43F5E",
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: "СТОП",
        });
        priceLinesRef.current.push(slLine);
      }

      const isModelD = signal.id.includes("model_d");
      if (Array.isArray(signal.takeProfitTargets)) {
        signal.takeProfitTargets.forEach((tp) => {
          if (tp.price > 0) {
            const tpLine = candleSeriesRef.current?.createPriceLine({
              price: tp.price,
              color: "#10B981",
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: isModelD ? `Рубеж +${tp.rewardRisk}R` : `ТП${tp.level} +${tp.rewardRisk}R`,
            });
            if (tpLine) priceLinesRef.current.push(tpLine);
          }
        });
      }
    }
  }, [signal]);

  // Live Binance WebSocket tick update
  useEffect(() => {
    if (
      !liveTick ||
      liveTick.symbol !== symbol ||
      liveTick.timeframe !== timeframe ||
      !candleSeriesRef.current ||
      !volumeSeriesRef.current ||
      lastCandleTimeRef.current === 0 ||
      liveTick.time < lastCandleTimeRef.current
    ) {
      return;
    }

    try {
      candleSeriesRef.current.update({
        time: liveTick.time as any,
        open: liveTick.open,
        high: liveTick.high,
        low: liveTick.low,
        close: liveTick.close,
      });
      volumeSeriesRef.current.update({
        time: liveTick.time as any,
        value: liveTick.volume,
        color:
          liveTick.close >= liveTick.open
            ? "rgba(16, 185, 129, 0.25)"
            : "rgba(244, 63, 94, 0.25)",
      });
      lastCandleTimeRef.current = liveTick.time;
    } catch {
      // Ignore out-of-order ticks during rapid pair switches
    }
  }, [liveTick, symbol, timeframe, candles]);

  const timeframes: Timeframe[] = ["15m", "1h", "4h", "1d"];
  const latestCandle = candles.length > 0 ? candles[candles.length - 1] : null;
  const activeTickPrice =
    liveTick && liveTick.symbol === symbol && liveTick.timeframe === timeframe
      ? liveTick.close
      : null;
  const currentPrice = activeTickPrice ?? latestCandle?.close ?? null;
  const isPositiveChange = (change24h ?? 0) >= 0;
  const baseSymbol = symbol.replace("USDT", "");

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0C0D0F] min-w-0 overflow-hidden">
      {/* Sleek Chart Toolbar */}
      <div className="min-h-12 lg:min-h-11 py-1.5 border-b border-[#24272E] px-2.5 sm:px-4 flex flex-wrap items-center justify-between bg-[#0C0D0F] shrink-0 gap-2">
        {/* Left: Symbol Switcher (mobile button) + Live Price + 24h % */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {onOpenMobileWatchlist ? (
            <button
              type="button"
              onClick={onOpenMobileWatchlist}
              aria-label={`Выбрать торговую пару (сейчас ${baseSymbol}/USDT)`}
              className="lg:hidden min-h-[40px] px-2.5 rounded-md bg-[#131518] border border-[#24272E] hover:border-[#323640] flex items-center gap-1 shrink-0 active:scale-95 transition-transform"
            >
              <span className="font-semibold text-sm text-[#F3F4F6] tracking-tight">
                {baseSymbol}
              </span>
              <span className="text-[11px] text-[#7C8494]">/USDT</span>
              <ChevronDown className="h-3.5 w-3.5 text-[#8E95A2] ml-0.5" />
            </button>
          ) : null}

          <div className={`${onOpenMobileWatchlist ? "hidden lg:flex" : "flex"} items-baseline gap-0.5 shrink-0`}>
            <span className="font-semibold text-sm text-[#F3F4F6] tracking-tight">
              {baseSymbol}
            </span>
            <span className="text-xs text-[#7C8494]">/USDT</span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-baseline sm:gap-2 leading-tight min-w-0">
            {currentPrice !== null && (
              <span className="font-mono tabular-nums text-sm font-semibold text-[#F3F4F6] shrink-0">
                {formatQuote(currentPrice)}
              </span>
            )}

            {typeof change24h === "number" && Number.isFinite(change24h) && (
              <span
                className={`font-mono tabular-nums text-[11px] sm:text-xs font-medium shrink-0 ${
                  isPositiveChange ? "text-[#10B981]" : "text-[#F43F5E]"
                }`}
              >
                {isPositiveChange ? "+" : ""}
                {change24h.toFixed(2)}%
              </span>
            )}
          </div>
        </div>

        {/* Right: Timeframe Switcher + Autofit + Focus toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div
            role="group"
            aria-label="Выбор таймфрейма"
            className="flex items-center bg-[#131518] p-0.5 rounded-md border border-[#24272E]"
          >
            {timeframes.map((tf) => {
              const isActive = timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onTimeframeChange(tf)}
                  title={`Таймфрейм ${TF_LABELS[tf]} [${TF_HOTKEYS[tf]}]`}
                  className={`px-2 py-1 min-h-[38px] lg:min-h-[28px] text-xs rounded transition-colors active:scale-95 ${
                    isActive
                      ? "bg-[#1A1D22] text-[#F59E0B] font-semibold border border-[#F59E0B]/40"
                      : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
                  }`}
                >
                  {TF_LABELS[tf]}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => chartRef.current?.timeScale().fitContent()}
            title="Масштабировать график по окну"
            aria-label="Авто-масштаб графика"
            className="flex items-center justify-center min-h-[38px] min-w-[38px] lg:min-h-[28px] lg:min-w-[28px] rounded-md bg-[#131518] hover:bg-[#1A1D22] text-[#8E95A2] hover:text-[#F3F4F6] border border-[#24272E] transition-colors active:scale-95"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              title={isExpanded ? "Показать боковые панели (Esc)" : "Фокус на график"}
              aria-label={isExpanded ? "Показать боковые панели" : "Режим фокуса графика"}
              aria-pressed={isExpanded}
              className={`hidden lg:flex items-center justify-center min-h-[28px] min-w-[28px] rounded-md border transition-colors ${
                isExpanded
                  ? "bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40"
                  : "bg-[#131518] hover:bg-[#1A1D22] text-[#8E95A2] hover:text-[#F3F4F6] border-[#24272E]"
              }`}
            >
              {isExpanded ? (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftClose className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Chart Canvas & Overlays */}
      <div
        ref={wrapperRef}
        className="flex-1 min-h-0 relative w-full overflow-hidden"
      >
        {loading && (
          <div className="absolute inset-0 z-20 bg-[#0C0D0F]/65 backdrop-blur-[2px] flex items-center justify-center">
            <div className="flex items-center gap-2 text-[#F59E0B] text-xs">
              <div className="h-3.5 w-3.5 border-2 border-[#F59E0B] border-t-transparent rounded-full animate-spin" />
              <span>Загрузка свечей...</span>
            </div>
          </div>
        )}

        {error && candles.length > 0 && (
          <div
            role="alert"
            className="absolute z-20 top-2 left-2 bg-[#131518]/95 border border-[#F59E0B]/40 rounded-md px-2.5 py-1.5 text-xs text-[#F59E0B] flex items-center gap-2 shadow-lg"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>Свечи не обновились</span>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="underline underline-offset-2 text-[#F3F4F6] hover:text-[#FBBF24] font-medium"
              >
                Повтор
              </button>
            )}
          </div>
        )}

        {!loading && !error && candles.length === 0 && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-6 text-center gap-2">
            <p className="text-xs text-[#8E95A2]">Нет свечных данных для отображения.</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[40px] px-3.5 rounded-md bg-[#131518] border border-[#24272E] hover:border-[#F59E0B] text-xs text-[#F3F4F6] flex items-center gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Загрузить</span>
              </button>
            )}
          </div>
        )}

        {error && candles.length === 0 && (
          <div className="absolute inset-0 z-30 bg-[#0C0D0F]/95 flex flex-col items-center justify-center p-6 text-center gap-3">
            <div className="p-2.5 rounded-md bg-[#F59E0B]/10 border border-[#F59E0B]/30">
              <AlertTriangle className="h-5 w-5 text-[#F59E0B]" />
            </div>
            <div className="text-sm font-semibold text-[#F3F4F6]">
              Не удалось загрузить график
            </div>
            <div className="text-xs text-[#8E95A2] max-w-sm leading-relaxed">
              {error}
            </div>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="mt-1 px-4 py-2 min-h-[44px] bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F] text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 active:scale-[0.98]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Повторить</span>
              </button>
            )}
          </div>
        )}

        <div ref={chartContainerRef} className="absolute inset-0 w-full h-full" />
      </div>
    </div>
  );
};
