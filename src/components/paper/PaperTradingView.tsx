"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, RotateCcw, Zap } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { TradeArchive, TradeDates, tradeDate } from "../paper/TradeArchive";
import { AutoClock, distance, fmtPrice } from "./AutoClock";
import type { PersistentPaperAccount as PaperAccount } from "@/core/paper/storage";
import { TradingSignal } from "@/core/types";
import { ModelDTelemetry } from "@/core/paper/model-d-tracker";
import { adminFetch } from "@/lib/admin-fetch";
import { BOT_UNIVERSE } from "@/core/paper/universe";

interface ModelDApiResponse {
  success: boolean;
  signal: TradingSignal;
  telemetry: ModelDTelemetry;
  error?: string;
}

export const PaperTradingView: React.FC = () => {
  const [account, setAccount] = useState<PaperAccount | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);

  const [selectedAsset, setSelectedAsset] = useState<string>("BTCUSDT");
  const [modelDData, setModelDData] = useState<ModelDApiResponse | null>(null);
  const [modelDError, setModelDError] = useState<string | null>(null);
  const [executingModelD, setExecutingModelD] = useState(false);
  const [deployingModelD, setDeployingModelD] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const fetchAccount = useCallback(async () => {
    try {
      const res = await fetch("/api/paper", {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      const data = await res.json();
      if (data.success && data.account) {
        setAccount(data.account);
        setOffline(false);
      } else setOffline(true);
    } catch {
      setOffline(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const requestId = React.useRef(0);
  const fetchModelD = useCallback(async (symbol: string) => {
    const id = ++requestId.current;
    try {
      const res = await fetch(`/api/signal-model-d?symbol=${symbol}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      const data = await res.json();
      if (id !== requestId.current) return;
      if (data.success) {
        setModelDData(data);
        setModelDError(null);
      } else {
        setModelDError(data.error || "Не удалось получить сигнал Model D");
      }
    } catch (err: any) {
      if (id !== requestId.current) return;
      setModelDError(err?.message || "Ошибка подключения к сервису Model D");
    }
  }, []);

  const runModelDCycle = async () => {
    setExecutingModelD(true);
    try {
      const res = await adminFetch(`/api/signal-model-d?symbol=${selectedAsset}&execute=true`, {
        method: "POST",
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      const data = await res.json();
      if (!data.success) {
        setModelDError(data.error || "Не удалось выполнить цикл Model D");
        toast.error(data.error || "Не удалось выполнить цикл Model D");
        return;
      }

      setModelDData(data);
      setModelDError(null);

      if (data.autoExecution?.openedPosition) {
        toast.success(
          `Model D: открыт ${data.autoExecution.openedPosition.type} по $${data.autoExecution.openedPosition.entryPrice.toLocaleString()} (риск до 0.5%)`
        );
      }
      if (data.autoExecution?.closedPositions?.length > 0) {
        data.autoExecution.closedPositions.forEach((cp: any) => {
          toast.info(
            `Model D: выход ${cp.closeReason} по $${(cp.exitPrice ?? cp.currentPrice).toLocaleString()} (PnL: ${cp.realizedPnl >= 0 ? "+" : ""}$${cp.realizedPnl})`
          );
        });
      }
      if (!data.autoExecution?.openedPosition && !data.autoExecution?.closedPositions?.length) {
        toast.info("Цикл Model D выполнен: новых входов или выходов нет.");
      }
      fetchAccount();
    } catch (err: any) {
      setModelDError(err?.message || "Ошибка выполнения цикла Model D");
      toast.error(err?.message || "Ошибка выполнения цикла Model D");
    } finally {
      setExecutingModelD(false);
    }
  };

  useEffect(() => {
    fetchAccount();
    const interval = setInterval(fetchAccount, 3000);
    return () => clearInterval(interval);
  }, [fetchAccount]);

  useEffect(() => {
    setModelDData(null);
    setModelDError(null);
    fetchModelD(selectedAsset);
    const interval = setInterval(() => fetchModelD(selectedAsset), 15000);
    return () => clearInterval(interval);
  }, [selectedAsset, fetchModelD]);

  const handleClosePosition = async (positionId: string) => {
    try {
      const res = await adminFetch("/api/paper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CLOSE", positionId }),
      });
      const data = await res.json();
      if (data.success) {
        setAccount(data.account);
        toast.success("Позиция закрыта.");
      } else {
        toast.error(data.error || "Не удалось закрыть позицию");
      }
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleDeployModelDTrade = async () => {
    if (modelDData?.signal?.stance !== "BUY" || modelDData.telemetry?.symbol !== selectedAsset || modelDError || offline) return;
    setDeployingModelD(true);
    try {
      const res = await adminFetch("/api/paper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "OPEN",
          signal: modelDData.signal,
          riskPercentage: 0.5,
          orderType: "MARKET",
          trailingStopType: "STRUCTURAL_SWING",
          swingTrailingBars: 5,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setAccount(data.account);
        toast.success(`Демо-сделка Model D (${modelDData.signal.stance}) открыта (риск 0.5%).`);
      } else {
        toast.error(data.error || "Не удалось открыть демо-позицию");
      }
    } catch (err: any) {
      toast.error(err.message || "Ошибка открытия позиции");
    } finally {
      setDeployingModelD(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      const res = await adminFetch("/api/paper", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "RESET", initialBalance: 10000 }),
      });
      const data = await res.json();
      if (data.success) {
        setAccount(data.account);
        setConfirmResetOpen(false);
        toast.success("Портфель сброшен до $10 000,00.");
      } else {
        toast.error(data.error || "Не удалось сбросить баланс");
      }
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setResetting(false);
    }
  };

  if (loading && !account) {
    return (
      <div className="flex-1 bg-[#0C0D0F] flex items-center justify-center p-12">
        <div className="h-5 w-5 border-2 border-[#F59E0B] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!account) return <div role="alert" className="p-5 text-sm text-[#F59E0B]">Нет связи со счётом Model D. Повторяем запрос…</div>;
  const equity = account.equity;
  const balance = account.balance - account.positions.reduce((sum,p)=>sum+(p.marginUsed ?? p.notionalValue),0);
  const unrealized = account.unrealizedPnl - account.positions.reduce((sum,p)=>sum+(p.openFee??0),0);
  const realized = account.tradeHistory.reduce((sum,t)=>sum+t.realizedPnl,0);
  const openPositions = account?.positions ?? [];
  const history = account?.tradeHistory ?? [];

  const activeModelDPosition = openPositions.find(
    (p) =>
      (p.asset === selectedAsset ||
        p.asset.replace("/", "") === selectedAsset.replace("/", "")) &&
      (p.strategyVersion === "MODEL_D" || p.trailingStopType === "STRUCTURAL_SWING")
  );

  const telemetry = !modelDError && modelDData?.telemetry?.symbol === selectedAsset ? modelDData.telemetry : undefined;
  const signal = telemetry ? modelDData?.signal : undefined;

  return (
    <div className="flex-1 overflow-y-auto terminal-panel-scroll bg-[#0C0D0F] min-h-0 w-full max-w-full min-w-0">
      <div className="mx-auto max-w-7xl p-3.5 sm:p-5 lg:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5 w-full min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#24272E] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-lg font-semibold text-[#F3F4F6] tracking-tight">
              Model D · Тренд (4H)
            </h1>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[#8E95A2]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
              LONG · риск до 0,5%
            </span>
          </div>
          <p className="text-xs text-[#8E95A2]">
            Вход на откате к EMA20, стоп 2,5×ATR и 5-свечной структурный трейлинг без фиксированного тейк-профита.
          </p>
          <p className="text-[11px] text-[#7C8494]">
            Снимок счёта · <span className="font-mono">{tradeDate(account.lastUpdated)}</span>
            {(offline || Date.now() - account.lastUpdated > 1500000) && (
              <span role="alert" className="ml-2 text-[#F59E0B] font-medium">· Данные устарели</span>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setConfirmResetOpen(true)}
          className="min-h-[44px] sm:min-h-[38px] flex items-center justify-center gap-1.5 text-xs font-medium text-[#8E95A2] hover:text-[#F3F4F6] bg-[#131518] hover:bg-[#1A1D22] px-3.5 py-2 rounded-md border border-[#24272E] transition-colors shrink-0 active:scale-[0.98]"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          <span>Сбросить цикл</span>
        </button>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
          <span className="text-xs text-[#8E95A2] block">Капитал (Equity)</span>
          <span className="text-lg sm:text-xl font-mono tabular-nums font-semibold text-[#F3F4F6] mt-1 block">
            ${equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
        <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
          <span className="text-xs text-[#8E95A2] block">Свободный баланс</span>
          <span className="text-lg sm:text-xl font-mono tabular-nums font-semibold text-[#F3F4F6] mt-1 block">
            ${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
        <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
          <span className="text-xs text-[#8E95A2] block">Нереализованный PnL</span>
          <span
            className={`text-lg sm:text-xl font-mono tabular-nums font-semibold mt-1 block ${
              unrealized >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
            }`}
          >
            {unrealized >= 0 ? "+" : ""}${unrealized.toFixed(2)}
          </span>
        </div>
        <div className="bg-[#131518] p-3.5 rounded-lg border border-[#24272E]">
          <span className="text-xs text-[#8E95A2] block">Реализованный PnL</span>
          <span
            className={`text-lg sm:text-xl font-mono tabular-nums font-semibold mt-1 block ${
              realized >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
            }`}
          >
            {realized >= 0 ? "+" : ""}${realized.toFixed(2)}
          </span>
        </div>
      </div>

      {/* Model D Control Panel */}
      <div className="bg-[#131518] border border-[#24272E] rounded-lg p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#24272E] pb-3">
          <span className="text-[13px] font-semibold text-[#F3F4F6]">
            Состояние стратегии
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1 bg-[#0C0D0F] p-1 rounded-md border border-[#24272E]">
              {BOT_UNIVERSE.map((sym) => {
                const isActive = selectedAsset === sym;
                return (
                  <button
                    key={sym}
                    type="button"
                    disabled={executingModelD || deployingModelD} onClick={() => setSelectedAsset(sym)}
                    className={`min-h-[36px] sm:min-h-[28px] px-2.5 rounded text-[11px] font-mono font-medium transition-colors active:scale-95 ${
                      isActive
                        ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40 font-semibold"
                        : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
                    }`}
                  >
                    {sym.replace("USDT", "")}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={runModelDCycle}
              disabled={executingModelD}
              className="min-h-[44px] sm:min-h-[34px] px-3.5 py-1.5 rounded-md bg-[#F59E0B] hover:bg-[#FBBF24] text-xs font-semibold text-[#0C0D0F] flex items-center gap-1.5 disabled:opacity-60 active:scale-[0.98] transition-colors"
            >
              <Zap className={`h-3.5 w-3.5 ${executingModelD ? "animate-pulse" : ""}`} />
              <span>{executingModelD ? "Выполняется…" : "Запустить цикл"}</span>
            </button>
          </div>
        </div>

        {modelDError && (
          <div className="flex items-start gap-2 rounded-md border border-[#F43F5E]/35 bg-[#F43F5E]/10 px-3 py-2">
            <AlertCircle className="h-4 w-4 text-[#F43F5E] shrink-0 mt-0.5" />
            <span className="text-xs text-[#FDA4AF]">{modelDError}</span>
          </div>
        )}

        <AutoClock lastUpdated={account.lastUpdated} />

        {telemetry && telemetry.symbol === selectedAsset && !modelDError && (
          <div className="border-l-2 border-[#F59E0B] pl-3 py-0.5 space-y-1 text-xs text-[#CBD5E1]">
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-medium">
              <span className="text-[#F59E0B]">
                {telemetry.trend4h === "BULLISH"
                  ? "Восходящий тренд"
                  : telemetry.trend4h === "BEARISH"
                    ? "Нисходящий тренд"
                    : "Смешанный тренд"}
              </span>
              <span className="font-mono tabular-nums">
                Цена ${fmtPrice(telemetry.currentPrice)}
              </span>
              <span className="font-mono tabular-nums text-[#8E95A2]">
                EMA20 ${fmtPrice(telemetry.ema20)} · {distance(telemetry.currentPrice, telemetry.ema20)} от цены
              </span>
            </div>
            <p className="text-[#8E95A2] leading-relaxed">
              {activeModelDPosition
                ? "Бот сопровождает позицию. Второй вход по активу исключён."
                : signal?.stance === "BUY"
                  ? "Сигнал LONG подтверждён. Вход зависит от лимитов риска и повторно по той же свече не выполняется."
                  : telemetry.trend4h === "BULLISH"
                    ? "План LONG. Минимум свечи должен коснуться EMA20 или уйти ниже, а закрытие — оказаться выше."
                    : "Автовход на паузе. Для LONG нужны закрытие выше EMA200 и EMA20 выше EMA50. На падение автоматически торгует отдельный бот во вкладке SHORT."}
            </p>
          </div>
        )}

        <p className="text-[11px] text-[#5F6673]">
          Сайт можно закрыть. Кнопка цикла запускает внеплановую проверку. Ручные сделки используют тот же демо-счёт.
        </p>

        {/* Clean Telemetry Row */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-3 pt-2 border-t border-[#24272E] text-xs">
          <div>
            <span className="text-[11px] text-[#8E95A2] block">Тренд 4ч</span>
            <span
              className={`font-semibold mt-0.5 block ${
                telemetry?.trend4h === "BULLISH"
                  ? "text-[#10B981]"
                  : telemetry?.trend4h === "BEARISH"
                    ? "text-[#F43F5E]"
                    : "text-[#8E95A2]"
              }`}
            >
              {telemetry?.trend4h === "BULLISH"
                ? "Вверх"
                : telemetry?.trend4h === "BEARISH"
                  ? "Вниз"
                  : telemetry ? "Боковик" : "—"}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-[#8E95A2] block">EMA 20</span>
            <span className="font-mono tabular-nums text-[#F3F4F6] mt-0.5 block">
              {telemetry ? `$${telemetry.ema20.toLocaleString()}` : "—"}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-[#8E95A2] block">EMA 50</span>
            <span className="font-mono tabular-nums text-[#F3F4F6] mt-0.5 block">
              {telemetry ? `$${telemetry.ema50.toLocaleString()}` : "—"}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-[#8E95A2] block">EMA 200</span>
            <span className="font-mono tabular-nums text-[#F3F4F6] mt-0.5 block">
              {telemetry ? `$${telemetry.ema200.toLocaleString()}` : "—"}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-[#8E95A2] block">{activeModelDPosition ? "Стоп позиции" : "Стоп при входе"}</span>
            <span className="font-mono tabular-nums text-[#F43F5E] mt-0.5 block">
              {activeModelDPosition ? "$"+fmtPrice(activeModelDPosition.stopLoss) : signal?.stance === "BUY" ? "$"+fmtPrice(signal.stopLoss) : "—"}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-[#8E95A2] block">Трейлинг (5 св.)</span>
            <span className="font-mono tabular-nums text-[#10B981] mt-0.5 block">
              {activeModelDPosition?.trailingStopPrice
                ? "$"+fmtPrice(activeModelDPosition.trailingStopPrice)
                : "—"}
            </span>
          </div>
        </div>

        {/* Action Bar */}
        <div className="pt-3 border-t border-[#24272E] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="text-xs text-[#8E95A2] leading-relaxed">
            {activeModelDPosition ? (
              <span>
                Открыта позиция{" "}
                <span className="text-[#10B981] font-semibold">
                  {activeModelDPosition.type} {selectedAsset.replace("USDT", "")}
                </span>{" "}
                · вход{" "}
                <span className="font-mono tabular-nums text-[#F3F4F6]">
                  ${activeModelDPosition.entryPrice.toLocaleString()}
                </span>{" "}
                · стоп{" "}
                <span className="font-mono tabular-nums text-[#F43F5E]">
                  ${activeModelDPosition.stopLoss.toLocaleString()}
                </span>{" "}
                · PnL{" "}
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    activeModelDPosition.unrealizedPnl >= 0
                      ? "text-[#10B981]"
                      : "text-[#F43F5E]"
                  }`}
                >
                  {activeModelDPosition.unrealizedPnl >= 0 ? "+" : ""}$
                  {activeModelDPosition.unrealizedPnl}
                </span>
              </span>
            ) : (
              <span>
                Сигнал:{" "}
                <span
                  className={`font-mono font-semibold ${
                    signal?.stance === "BUY"
                      ? "text-[#10B981]"
                      : signal?.stance === "SHORT"
                        ? "text-[#F43F5E]"
                        : "text-[#F3F4F6]"
                  }`}
                >
                  {signal?.stance ?? (modelDError ? "Ошибка" : "Загрузка…")}
                </span>
                {signal?.invalidationConditions?.[0] &&
                  signal.stance !== "BUY" &&
                  signal.stance !== "SHORT" && (
                    <span className="text-[#5F6673]"> · {signal.invalidationConditions[0]}</span>
                  )}
              </span>
            )}
          </div>

          {activeModelDPosition ? (
            <button
              type="button"
              onClick={() => handleClosePosition(activeModelDPosition.id)}
              className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold bg-[#F43F5E]/12 hover:bg-[#F43F5E]/20 text-[#F43F5E] rounded-md border border-[#F43F5E]/35 transition-colors shrink-0 active:scale-[0.98]"
            >
              Закрыть позицию
            </button>
          ) : (
            <button
              type="button"
              onClick={handleDeployModelDTrade}
              disabled={deployingModelD || signal?.stance !== "BUY" || offline}
              className={`min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 active:scale-[0.98] ${
                signal?.stance === "BUY"
                  ? "bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F]"
                  : signal?.stance === "SHORT"
                    ? "bg-[#F43F5E] hover:bg-[#FB7185] text-white"
                    : "bg-[#1A1D22] hover:bg-[#24272E] text-[#F3F4F6] border border-[#24272E]"
              }`}
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>
                {deployingModelD
                  ? "Открытие..."
                  : signal?.stance === "BUY"
                    ? "Открыть Long (риск 0.5%)"
                    : signal?.stance === "SHORT"
                      ? "SHORT в отдельной вкладке"
                      : "Ожидание сигнала"}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Open Positions */}
      <div className="bg-[#131518] rounded-lg border border-[#24272E] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#24272E] flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">
            Активные позиции ({openPositions.length})
          </h3>
          <span className="text-[11px] text-[#5F6673]">Обновляется автоматически</span>
        </div>

        {openPositions.length === 0 ? (
          <div className="p-8 text-center text-[#8E95A2] text-xs">
            Активных позиций нет. Сделку можно открыть выше или прямо из Терминала.
          </div>
        ) : (
          <>
            <div className="md:hidden space-y-2.5 p-3">
              {openPositions.map((pos) => {
                const isProfit = pos.unrealizedPnl >= 0;
                const isModelD =
                  pos.strategyVersion === "MODEL_D" ||
                  pos.trailingStopType === "STRUCTURAL_SWING";
                return (
                  <div
                    key={pos.id}
                    className="bg-[#0C0D0F] border border-[#24272E] rounded-lg p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between border-b border-[#24272E] pb-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#F3F4F6]">{pos.asset}<span className="block text-[11px] font-normal text-[#AEB6C3]">Вход · {tradeDate(pos.openedAt)}</span></span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                            pos.type === "LONG"
                              ? "bg-[#10B981]/12 text-[#10B981]"
                              : "bg-[#F43F5E]/12 text-[#F43F5E]"
                          }`}
                        >
                          {pos.type}
                        </span>
                      </div>
                      <span
                        className={`font-mono tabular-nums font-semibold text-xs ${
                          isProfit ? "text-[#10B981]" : "text-[#F43F5E]"
                        }`}
                      >
                        {isProfit ? "+" : ""}${pos.unrealizedPnl} ({isProfit ? "+" : ""}
                        {pos.unrealizedPnlPercent}%)
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Вход</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">
                          ${pos.entryPrice.toLocaleString()}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Текущая</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">
                          ${pos.currentPrice.toLocaleString()}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Стоп</span>
                        <span className="font-mono tabular-nums text-[#F43F5E]">
                          ${pos.stopLoss.toLocaleString()}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Цель</span>
                        <span className="font-mono tabular-nums text-[#10B981]">
                          {isModelD ? "Трейлинг" : `$${pos.takeProfit.toLocaleString()}`}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleClosePosition(pos.id)}
                      className="min-h-[44px] w-full py-2 text-xs font-semibold bg-[#F43F5E]/12 hover:bg-[#F43F5E]/20 text-[#F43F5E] rounded-md border border-[#F43F5E]/30 transition-colors active:scale-[0.98]"
                    >
                      Закрыть позицию
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[800px] text-left text-xs">
                <thead className="text-[#8E95A2] border-b border-[#24272E]">
                  <tr>
                    <th className="p-3 font-medium">Инструмент</th>
                    <th className="p-3 font-medium">Модель</th>
                    <th className="p-3 font-medium">Тип</th>
                    <th className="p-3 font-medium">Объём</th>
                    <th className="p-3 font-medium">Вход</th>
                    <th className="p-3 font-medium">Текущая</th>
                    <th className="p-3 font-medium">Стоп</th>
                    <th className="p-3 font-medium">Цель</th>
                    <th className="p-3 font-medium">PnL</th>
                    <th className="p-3 font-medium text-right">Действие</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#24272E]/70 font-mono tabular-nums text-[#F3F4F6]">
                  {openPositions.map((pos) => {
                    const isProfit = pos.unrealizedPnl >= 0;
                    const isModelD =
                      pos.strategyVersion === "MODEL_D" ||
                      pos.trailingStopType === "STRUCTURAL_SWING";
                    return (
                      <tr key={pos.id} className="hover:bg-[#1A1D22]/60 transition-colors">
                        <td className="p-3 font-sans font-semibold">{pos.asset}<span className="block text-[11px] font-normal text-[#AEB6C3]">Вход · {tradeDate(pos.openedAt)}</span></td>
                        <td className="p-3 font-sans text-[#8E95A2]">
                          {isModelD ? "Model D" : "Терминал"}
                        </td>
                        <td className="p-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              pos.type === "LONG"
                                ? "bg-[#10B981]/12 text-[#10B981]"
                                : "bg-[#F43F5E]/12 text-[#F43F5E]"
                            }`}
                          >
                            {pos.type}
                          </span>
                        </td>
                        <td className="p-3">{pos.sizeUnits}</td>
                        <td className="p-3">${pos.entryPrice.toLocaleString()}</td>
                        <td className="p-3 font-semibold">${pos.currentPrice.toLocaleString()}</td>
                        <td className="p-3 text-[#F43F5E]">${pos.stopLoss.toLocaleString()}</td>
                        <td className="p-3 text-[#10B981] font-sans">
                          {isModelD ? "Трейлинг" : `$${pos.takeProfit.toLocaleString()}`}
                        </td>
                        <td
                          className={`p-3 font-semibold ${
                            isProfit ? "text-[#10B981]" : "text-[#F43F5E]"
                          }`}
                        >
                          {isProfit ? "+" : ""}${pos.unrealizedPnl} ({isProfit ? "+" : ""}
                          {pos.unrealizedPnlPercent}%)
                        </td>
                        <td className="p-3 text-right font-sans">
                          <button
                            type="button"
                            onClick={() => handleClosePosition(pos.id)}
                            className="px-2.5 py-1 text-[11px] font-medium bg-[#F43F5E]/12 hover:bg-[#F43F5E]/20 text-[#F43F5E] rounded border border-[#F43F5E]/30 transition-colors"
                          >
                            Закрыть
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Closed History */}
      <div className="bg-[#131518] rounded-lg border border-[#24272E] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#24272E] flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">
            Текущий цикл · закрытые сделки ({history.length})
          </h3>
        </div>

        {history.length === 0 ? (
          <div className="p-8 text-center text-[#8E95A2] text-xs">
            В истории пока нет закрытых сделок.
          </div>
        ) : (
          <>
            <div className="md:hidden space-y-2 p-3">
              {history.map((h) => (
                <div key={h.id} className="bg-[#0C0D0F] border border-[#24272E] rounded-lg p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-[#F3F4F6]">{h.asset} · {h.type}</span>
                    <span
                      className={`font-mono tabular-nums font-semibold text-xs ${
                        h.realizedPnl >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                      }`}
                    >
                      {h.realizedPnl >= 0 ? "+" : ""}${h.realizedPnl}
                    </span>
                  </div>
                  <TradeDates start={h.openedAt} end={h.closedAt} />
                  <div className="flex items-center justify-between text-xs text-[#8E95A2]">
                    <span className="font-mono tabular-nums">
                      ${h.entryPrice.toLocaleString()} → ${(h.exitPrice ?? h.currentPrice).toLocaleString()}
                    </span>
                    <span>
                      {h.closeReason === "TAKE_PROFIT_HIT"
                        ? "Тейк-профит"
                        : h.closeReason === "STOP_LOSS_HIT"
                          ? "Стоп-лосс"
                          : h.closeReason === "TRAILING_STOP_HIT"
                            ? "Трейлинг-стоп"
                            : h.closeReason?.replace(/_/g, " ")}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="text-[#8E95A2] border-b border-[#24272E]">
                  <tr>
                    <th className="p-3 font-medium">Инструмент</th>
                    <th className="p-3 font-medium">Причина выхода</th>
                    <th className="p-3 font-medium">Вход</th>
                    <th className="p-3 font-medium">Выход</th>
                    <th className="p-3 font-medium">PnL</th>
                    <th className="p-3 font-medium text-right">Время</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#24272E]/70 font-mono tabular-nums text-[#F3F4F6]">
                  {history.map((h) => (
                    <tr key={h.id} className="hover:bg-[#1A1D22]/60 transition-colors">
                      <td className="p-3 font-sans font-semibold">{h.asset}</td>
                      <td className="p-3 font-sans text-[#8E95A2]">
                        {h.closeReason === "TAKE_PROFIT_HIT"
                          ? "Тейк-профит"
                          : h.closeReason === "STOP_LOSS_HIT"
                            ? "Стоп-лосс"
                            : h.closeReason === "TRAILING_STOP_HIT"
                              ? "Трейлинг-стоп"
                              : h.closeReason?.replace(/_/g, " ")}
                      </td>
                      <td className="p-3">${h.entryPrice.toLocaleString()}</td>
                      <td className="p-3">${(h.exitPrice ?? h.currentPrice).toLocaleString()}</td>
                      <td
                        className={`p-3 font-semibold ${
                          h.realizedPnl >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                        }`}
                      >
                        {h.realizedPnl >= 0 ? "+" : ""}${h.realizedPnl}
                      </td>
                      <td className="p-3 text-[#8E95A2] text-right">
                        <TradeDates start={h.openedAt} end={h.closedAt} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <TradeArchive cycles={account?.archive} />

      <ConfirmDialog
        open={confirmResetOpen}
        title="Сбросить цикл Model D?"
        description="Виртуальный портфель вернётся к $10 000. Текущие сделки сохранятся в архив, а открытые позиции будут прерваны."
        confirmLabel="Сбросить цикл"
        variant="danger"
        busy={resetting}
        onConfirm={handleReset}
        onCancel={() => setConfirmResetOpen(false)}
      />
      </div>
    </div>
  );
};
