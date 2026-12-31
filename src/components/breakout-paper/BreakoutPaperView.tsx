"use client";

import React, { useEffect, useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { fmtExitReason } from "@/lib/format";
import { TradeArchive, TradeDates, tradeDate } from "../paper/TradeArchive";
import { AutoClock, distance, fmtPrice } from "../paper/AutoClock";
import {
  BreakoutAccount,
  BreakoutAssetState,
  BreakoutClosedTrade,
  BreakoutPosition,
  BreakoutSnapshot,
  BreakoutTelemetry,
} from "@/core/breakout-paper/types";
import { BreakoutEquityChart } from "./BreakoutEquityChart";
import { BOT_UNIVERSE } from "@/core/paper/universe";
import { adminFetch } from "@/lib/admin-fetch";

export const BreakoutPaperView: React.FC = () => {
  const [account, setAccount] = useState<BreakoutAccount | null>(null);
  const [snapshots, setSnapshots] = useState<BreakoutSnapshot[]>([]);
  const [telemetries, setTelemetries] = useState<Record<string, BreakoutTelemetry>>({});
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [triggeringCycle, setTriggeringCycle] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const fetchStatus = async () => {
    try {
      const res = await fetch("/api/breakout", {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      const data = await res.json();
      if (data.success && data.account) {
        setAccount(data.account);
        setOffline(false);
        setTelemetries(data.account.telemetries ?? {});
        if (Array.isArray(data.snapshots)) {
          setSnapshots(data.snapshots);
        }
      } else setOffline(true);
    } catch {
      setOffline(true);
    } finally {
      setLoading(false);
    }
  };

  const handleRunCycle = async () => {
    setTriggeringCycle(true);
    try {
      const res = await adminFetch("/api/breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cycle" }),
      });
      const data = await res.json();
      if (data.success && data.report) {
        setOffline(false);
        setAccount(data.report.account);
        const nextTelemetries =
          data.report.telemetries && Object.keys(data.report.telemetries).length > 0
            ? data.report.telemetries
            : data.report.account?.telemetries;
        if (nextTelemetries && Object.keys(nextTelemetries).length > 0) {
          setTelemetries(nextTelemetries);
        }
        if (data.snapshots) setSnapshots(data.snapshots);

        if (data.report.skipped) {
          toast.info(
            data.report.skipReason ||
              "Цикл пропущен: повторный запуск ограничен интервалом 60с."
          );
          return;
        }

        if (data.report.openedPositionsThisCycle?.length > 0) {
          data.report.openedPositionsThisCycle.forEach((p: BreakoutPosition) => {
            toast.success(
              `Открыта позиция: ${p.asset} ${p.direction} по $${p.entryPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })} (стоп: $${p.stopPrice.toFixed(2)})`
            );
          });
        }

        if (data.report.closedTradesThisCycle?.length > 0) {
          data.report.closedTradesThisCycle.forEach((t: BreakoutClosedTrade) => {
            const pnlFormatted = `${t.netPnl >= 0 ? "+" : ""}$${t.netPnl.toFixed(2)} (${t.rMultiple >= 0 ? "+" : ""}${t.rMultiple.toFixed(2)}R)`;
            toast.info(`Выход (${t.exitReason}): ${t.asset} ${pnlFormatted}`);
          });
        }

        toast.success("Цикл Пробой V2 выполнен по текущим данным Binance.");
      } else {
        toast.error(data.error || "Ошибка выполнения цикла");
      }
    } catch (err: any) {
      toast.error(err.message || "Ошибка подключения к Afterburner API");
    } finally {
      setTriggeringCycle(false);
    }
  };

  const handleResetAccount = async () => {
    setResetting(true);
    try {
      const res = await adminFetch("/api/breakout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const data = await res.json();
      if (data.success && data.account) {
        setAccount(data.account);
        setSnapshots([]);
        setTelemetries({});
        setConfirmResetOpen(false);
        toast.success("Демо-счёт сброшен до $10 000");
      } else {
        toast.error(data.error || "Ошибка сброса");
      }
    } catch (err: any) {
      toast.error(err.message || "Ошибка сброса");
    } finally {
      setResetting(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 6000);
    return () => clearInterval(interval);
  }, []);

  if (!account) return <div role="status" className="p-5 text-sm text-[#CBD5E1]">{loading ? "Загрузка счёта…" : "Нет связи со счётом Afterburner. Повторяем запрос…"}</div>;
  const netOpen = account.unrealizedPnl - account.positions.reduce((sum,p)=>sum+p.feesPaid,0);
  const totalReturnDollar = account ? account.equity - account.initialBalance : 0;
  const totalReturnPercent = account ? (totalReturnDollar / account.initialBalance) * 100 : 0;

  const getStateBadge = (state?: BreakoutAssetState) => {
    switch (state) {
      case "BREAKOUT DETECTED":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#F59E0B]/12 text-[#F59E0B] border border-[#F59E0B]/30">
            ПРОБОЙ
          </span>
        );
      case "POSITION OPEN":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#10B981]/12 text-[#10B981] border border-[#10B981]/30">
            В ПОЗИЦИИ
          </span>
        );
      case "EXIT":
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#F43F5E]/12 text-[#F43F5E] border border-[#F43F5E]/30">
            ВЫХОД
          </span>
        );
      case "WAIT":
      default:
        return (
          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#1A1D22] text-[#8E95A2] border border-[#24272E]">
            ОЖИДАНИЕ
          </span>
        );
    }
  };

  return (
    <div className="flex-1 overflow-y-auto terminal-panel-scroll bg-[#0C0D0F] min-h-0 w-full max-w-full min-w-0">
      <div className="mx-auto max-w-7xl p-3.5 sm:p-5 lg:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5 w-full max-w-full min-w-0">
      {/* ========================================================================= */}
      {/* 1. TOP BANNER / SYSTEM CONTROLS (HEADER) */}
      {/* ========================================================================= */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#24272E] pb-4 w-full max-w-full min-w-0">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-lg font-semibold text-[#F3F4F6] tracking-tight">
              Afterburner (4H)
            </h1>
            {!loading && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[#8E95A2]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                LONG · цикл каждые 10 мин
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#7C8494]">
            Снимок счёта · <span className="font-mono">{tradeDate(account.lastUpdated)}</span>
            {(offline || Date.now() - account.lastUpdated > 1500000) && (
              <span role="alert" className="ml-2 text-[#F59E0B] font-medium">· Данные устарели</span>
            )}
          </p>
          <details className="text-xs text-[#8E95A2]">
            <summary className="cursor-pointer hover:text-[#F3F4F6] transition-colors inline-block">
              Параметры стратегии (все монеты · 4ч)
            </summary>
            <p className="mt-1.5 font-mono text-[11px] text-[#8E95A2]">
              Вход: T+1 OPEN · Стоп: 2×ATR · Объём ≥ 1.2× · Выход: канал 10 св. · Кулдаун: 5 св.
            </p>
          </details>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={handleRunCycle}
            disabled={triggeringCycle}
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-md text-xs font-semibold bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F] transition-colors disabled:opacity-50 flex items-center justify-center gap-2 active:scale-[0.98]"
          >
            <Play className={`h-3.5 w-3.5 shrink-0 ${triggeringCycle ? "animate-spin" : "fill-[#0C0D0F]"}`} />
            <span>{triggeringCycle ? "Расчёт..." : "Запустить цикл"}</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            disabled={resetting}
            className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-md text-xs font-medium bg-[#131518] hover:bg-[#1A1D22] text-[#8E95A2] hover:text-[#F3F4F6] border border-[#24272E] transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5 active:scale-[0.98]"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>Сброс</span>
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. ACCOUNT OVERVIEW */}
      {/* ========================================================================= */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-[#131518] border border-[#24272E] p-3.5 rounded-lg flex flex-col justify-between min-h-[96px]">
            <span className="text-xs text-[#8E95A2] break-words">Эквити (Equity)</span>
            <div className="text-lg sm:text-xl font-semibold font-mono tabular-nums text-[#F3F4F6] truncate my-1">
              ${account ? account.equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "10,000.00"}
            </div>
            <div className={`text-[11px] font-mono tabular-nums truncate ${totalReturnPercent >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"}`}>
              {totalReturnPercent >= 0 ? "+" : ""}{totalReturnPercent.toFixed(2)}% ({totalReturnDollar >= 0 ? "+" : ""}${totalReturnDollar.toFixed(2)})
            </div>
          </div>

          <div className="bg-[#131518] border border-[#24272E] p-3.5 rounded-lg flex flex-col justify-between min-h-[96px]">
            <span className="text-xs text-[#8E95A2] break-words">Доступный кэш</span>
            <div className="text-lg sm:text-xl font-semibold font-mono tabular-nums text-[#F3F4F6] truncate my-1">
              ${account ? account.cash.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "10,000.00"}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#5F6673] truncate">
              Старт · ${account.initialBalance.toLocaleString()}
            </div>
          </div>

          <div className="bg-[#131518] border border-[#24272E] p-3.5 rounded-lg flex flex-col justify-between min-h-[96px]">
            <span className="text-xs text-[#8E95A2] break-words">Реализованный PnL</span>
            <div className={`text-lg sm:text-xl font-semibold font-mono tabular-nums truncate my-1 ${account && account.realizedPnl >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"}`}>
              {account && account.realizedPnl >= 0 ? "+" : ""}${account ? account.realizedPnl.toFixed(2) : "0.00"}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#5F6673] truncate">
              Комиссии: ${account ? account.fees.toFixed(2) : "0.00"}
            </div>
          </div>

          <div className="bg-[#131518] border border-[#24272E] p-3.5 rounded-lg flex flex-col justify-between min-h-[96px]">
            <span className="text-xs text-[#8E95A2] break-words">Нереализованный PnL</span>
            <div className={`text-lg sm:text-xl font-semibold font-mono tabular-nums truncate my-1 ${account && netOpen >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"}`}>
              {account && netOpen >= 0 ? "+" : ""}${account ? netOpen.toFixed(2) : "0.00"}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#5F6673] truncate">
              Открыто: {account ? account.positions.length : 0}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-0 sm:gap-3 bg-[#131518] border border-[#24272E] rounded-lg divide-x divide-[#24272E]">
          <div className="p-3 min-w-0">
            <span className="text-[11px] text-[#8E95A2] block">Просадка</span>
            <span className="font-mono tabular-nums text-sm font-semibold text-[#F43F5E] block mt-0.5 truncate">
              {account ? account.stats.currentDrawdown.toFixed(2) : "0.00"}%
            </span>
            <span className="font-mono tabular-nums text-[10px] text-[#5F6673] block truncate">
              макс {account ? account.stats.maxDrawdown.toFixed(2) : "0.00"}%
            </span>
          </div>
          <div className="p-3 min-w-0">
            <span className="text-[11px] text-[#8E95A2] block">Винрейт / PF</span>
            <span className="font-mono tabular-nums text-sm font-semibold text-[#F3F4F6] block mt-0.5 truncate">
              {account.stats.totalTrades ? account.stats.winRate.toFixed(1)+"%" : "—"}
            </span>
            <span className="font-mono tabular-nums text-[10px] text-[#5F6673] block truncate">
              PF {account.stats.losingTrades ? account.stats.profitFactor.toFixed(2) : account.stats.winningTrades ? "∞" : "—"}
            </span>
          </div>
          <div className="p-3 min-w-0">
            <span className="text-[11px] text-[#8E95A2] block">Сделок</span>
            <span className="font-mono tabular-nums text-sm font-semibold text-[#F3F4F6] block mt-0.5 truncate">
              {account ? account.stats.totalTrades : 0}
            </span>
            <span className="font-mono tabular-nums text-[10px] text-[#5F6673] block truncate">
              W {account ? account.stats.winningTrades : 0} · L {account ? account.stats.losingTrades : 0}
            </span>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. OPEN POSITIONS */}
      {/* ========================================================================= */}
      <div className="bg-[#131518] border border-[#24272E] rounded-lg p-4 space-y-3 w-full max-w-full min-w-0">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
            Открытые позиции ({account?.positions.length || 0})
          </h2>
          {account && account.positions.length > 0 && (
            <span className="text-[11px] font-mono text-[#10B981]">В рынке</span>
          )}
        </div>

        {account && account.positions.length > 0 ? (
          <>
            {/* Mobile Cards View (< md) */}
            <div className="md:hidden space-y-3">
              {account.positions.map((pos) => {
                const isProfit = pos.unrealizedPnl >= pos.feesPaid;
                return (
                  <div
                    key={pos.id}
                    className="bg-[#0C0D0F] border border-[#24272E] rounded-lg p-3.5 space-y-3"
                  >
                    <div className="flex flex-wrap gap-2 items-center justify-between border-b border-[#24272E] pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#F3F4F6]">{pos.asset}<span className="block text-[11px] font-normal text-[#AEB6C3]">Вход · {tradeDate(pos.entryTimestamp)}</span></span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                            pos.direction === "LONG"
                              ? "bg-[#10B981]/12 text-[#10B981] border border-[#10B981]/30"
                              : "bg-[#F43F5E]/12 text-[#F43F5E] border border-[#F43F5E]/30"
                          }`}
                        >
                          {pos.direction}
                        </span>
                      </div>
                      <div
                        className={`text-xs font-mono tabular-nums font-semibold ${
                          isProfit ? "text-[#10B981]" : "text-[#F43F5E]"
                        }`}
                      >
                        {isProfit ? "+" : ""}${(pos.unrealizedPnl - pos.feesPaid).toFixed(2)} ({isProfit ? "+" : ""}{((pos.unrealizedPnl - pos.feesPaid) / pos.riskDollar).toFixed(2)}R)
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Вход</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">
                          ${pos.entryPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Текущая</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">
                          ${pos.currentPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Стоп (2×ATR)</span>
                        <span className="font-mono tabular-nums text-[#F43F5E]">
                          ${pos.stopPrice.toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Канал выхода</span>
                        <span className="font-mono tabular-nums text-[#F59E0B]">
                          ${pos.channelExitLevel.toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Размер</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">
                          ${pos.positionSizeDollar.toFixed(2)} ({pos.units.toLocaleString("en-US",{maximumFractionDigits:6})})
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-[#8E95A2] block">Риск</span>
                        <span className="font-mono tabular-nums text-[#8E95A2]">
                          ${pos.riskDollar.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#24272E] text-[#8E95A2] text-left">
                    <th className="pb-2 font-medium">Актив</th>
                    <th className="pb-2 font-medium">Направление</th>
                    <th className="pb-2 font-medium">Вход</th>
                    <th className="pb-2 font-medium">Стоп</th>
                    <th className="pb-2 font-medium">Выход (канал)</th>
                    <th className="pb-2 font-medium">Текущая</th>
                    <th className="pb-2 font-medium">Размер</th>
                    <th className="pb-2 font-medium">PnL</th>
                    <th className="pb-2 font-medium text-right">R</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#24272E]/70 font-mono tabular-nums text-[#F3F4F6]">
                  {account.positions.map((pos) => (
                    <tr key={pos.id} className="hover:bg-[#1A1D22]/60 transition-colors">
                      <td className="py-2.5 font-sans font-semibold">{pos.asset}<span className="block text-[11px] font-normal text-[#AEB6C3]">Вход · {tradeDate(pos.entryTimestamp)}</span></td>
                      <td className="py-2.5">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            pos.direction === "LONG"
                              ? "bg-[#10B981]/12 text-[#10B981]"
                              : "bg-[#F43F5E]/12 text-[#F43F5E]"
                          }`}
                        >
                          {pos.direction}
                        </span>
                      </td>
                      <td className="py-2.5">${pos.entryPrice.toFixed(2)}</td>
                      <td className="py-2.5 text-[#F43F5E]">${pos.stopPrice.toFixed(2)}</td>
                      <td className="py-2.5 text-[#F59E0B]">${pos.channelExitLevel.toFixed(2)}</td>
                      <td className="py-2.5">${pos.currentPrice.toFixed(2)}</td>
                      <td className="py-2.5">${pos.positionSizeDollar.toFixed(2)}</td>
                      <td
                        className={`py-2.5 font-semibold ${
                          pos.unrealizedPnl >= pos.feesPaid ? "text-[#10B981]" : "text-[#F43F5E]"
                        }`}
                      >
                        {pos.unrealizedPnl >= pos.feesPaid ? "+" : ""}${(pos.unrealizedPnl - pos.feesPaid).toFixed(2)}
                      </td>
                      <td
                        className={`py-2.5 font-semibold text-right ${
                          pos.unrealizedPnl >= pos.feesPaid ? "text-[#10B981]" : "text-[#F43F5E]"
                        }`}
                      >
                        {pos.unrealizedPnl >= pos.feesPaid ? "+" : ""}{((pos.unrealizedPnl - pos.feesPaid) / pos.riskDollar).toFixed(2)}R
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="py-6 text-center text-xs text-[#8E95A2]">
            Открытых позиций нет — бот ожидает подтверждённого пробоя 4H-свечи.
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 4. CURRENT SIGNALS / MONITORING */}
      {/* ========================================================================= */}
      <div className="space-y-2.5 w-full max-w-full min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
            Мониторинг активов (4H)
          </h2>
          <AutoClock lastUpdated={account.lastUpdated} />
        </div>

        {Object.keys(telemetries).length === 0 && (
          <p className="text-xs text-[#8E95A2] bg-[#131518] border border-[#24272E] rounded-md px-3 py-2 leading-relaxed">
            Ожидаем расчёт уровней на следующей автоматической проверке.
          </p>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {BOT_UNIVERSE.map((symbol) => {
            const tel = telemetries[symbol];
            const pos = account?.positions.find((p) => p.asset === symbol);

            return (
              <div
                key={symbol}
                className="bg-[#131518] border border-[#24272E] p-4 rounded-lg space-y-3 w-full max-w-full min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#F3F4F6]">
                      {symbol.replace("USDT", "/USDT")}
                    </span>
                    {getStateBadge(pos ? "POSITION OPEN" : tel?.state)}
                  </div>
                  <div className="font-mono tabular-nums text-sm font-medium text-[#F3F4F6]">
                    {tel ? `$${tel.currentPrice.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : "—"}
                  </div>
                </div>

                {tel?.nextHigh ? (
                  <div className="border-l-2 border-[#F59E0B] pl-2.5 text-xs leading-relaxed text-[#CBD5E1]">
                    <div className="font-medium text-[#F59E0B]">
                      {tel.trendUp ? "Рост" : "Снижение"} за 20 свечей ·{" "}
                      {pos ? "Сопровождение " + pos.direction : "План LONG"}
                    </div>
                    {pos ? (
                      <>До стопа {distance(tel.currentPrice, pos.stopPrice)}. Новый вход по активу закрыт.</>
                    ) : tel.cooldownRemainingBars > 0 ? (
                      <>Пауза после выхода · {tel.cooldownRemainingBars} св.</>
                    ) : (
                      <>
                        Следующий порог ${fmtPrice(tel.nextHigh)} ·{" "}
                        {tel.currentPrice > tel.nextHigh
                          ? "цена выше уровня"
                          : "до пробоя " + distance(tel.currentPrice, tel.nextHigh)}
                        . Нужен также объём ≥ 1,2× на закрытии.
                      </>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#5F6673]">Ждём данные серверного цикла</p>
                )}

                <p className="text-[11px] text-[#AEB6C3]">Уровни на закрытой свече</p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 pt-2 border-t border-[#24272E] text-xs">
                  <div>
                    <span className="text-[11px] text-[#8E95A2] block">HH20 (Пробой Вверх)</span>
                    <span className="font-mono tabular-nums text-[#F3F4F6]">
                      {tel ? `$${tel.hh20.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#8E95A2] block">LL20 (Пробой Вниз)</span>
                    <span className="font-mono tabular-nums text-[#F3F4F6]">
                      {tel ? `$${tel.ll20.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#8E95A2] block">Объёмный фильтр</span>
                    <span
                      className={`font-mono tabular-nums ${
                        tel && tel.volumeRatio >= 1.2 ? "text-[#10B981] font-semibold" : "text-[#F3F4F6]"
                      }`}
                    >
                      {tel ? `${tel.volumeRatio.toFixed(2)}x` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#8E95A2] block">ATR(14)</span>
                    <span className="font-mono tabular-nums text-[#F3F4F6]">
                      {tel ? `$${tel.atr14.toFixed(2)}` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#8E95A2] block">Выход из канала</span>
                    <span className="font-mono tabular-nums text-[#F59E0B]">
                      {tel ? `$${tel.channelExitLevel.toFixed(2)}` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#8E95A2] block">Кулдаун</span>
                    <span className="text-[#F3F4F6]">
                      {tel && tel.cooldownRemainingBars > 0
                        ? `${tel.cooldownRemainingBars} св. (${tel.cooldownRemainingBars * 4}ч)`
                        : !tel
                          ? "—"
                          : pos
                            ? "В позиции"
                            : "Нет паузы"}
                    </span>
                  </div>
                </div>

                {pos && (
                  <div className="pt-2.5 border-t border-[#10B981]/25 flex flex-wrap gap-1 items-center justify-between text-xs font-mono tabular-nums">
                    <span className="text-[#10B981] font-semibold">
                      {pos.direction} · Риск ${pos.riskDollar.toFixed(2)}
                    </span>
                    <span className={pos.unrealizedPnl >= pos.feesPaid ? "text-[#10B981]" : "text-[#F43F5E]"}>
                      {pos.unrealizedPnl >= pos.feesPaid ? "+" : ""}${(pos.unrealizedPnl - pos.feesPaid).toFixed(2)} ({pos.unrealizedPnl >= pos.feesPaid ? "+" : ""}{((pos.unrealizedPnl - pos.feesPaid) / pos.riskDollar).toFixed(2)}R)
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 5. EQUITY CURVE */}
      {/* ========================================================================= */}
      <BreakoutEquityChart
        snapshots={snapshots}
        initialBalance={account?.initialBalance ?? 10000}
        currentEquity={account?.equity}
        recordedAt={account.lastUpdated}
      />

      {/* ========================================================================= */}
      {/* 6. TRADE HISTORY */}
      {/* ========================================================================= */}
      <div className="bg-[#131518] border border-[#24272E] rounded-lg p-4 space-y-3 w-full max-w-full min-w-0">
        <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
          Текущий цикл · закрытые сделки ({account?.tradeHistory.length || 0})
        </h2>

        {account && account.tradeHistory.length > 0 ? (
          <>
            {/* Mobile Trade Cards (< md) */}
            <div className="md:hidden space-y-2.5">
              {account.tradeHistory
                .slice()
                .reverse()
                .map((t) => {
                  const isProfit = t.netPnl >= 0;
                  return (
                    <div
                      key={t.id}
                      className="bg-[#0C0D0F] border border-[#24272E] rounded-lg p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between border-b border-[#24272E] pb-2">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#F3F4F6] text-sm">{t.asset}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                              t.direction === "LONG"
                                ? "bg-[#10B981]/12 text-[#10B981]"
                                : "bg-[#F43F5E]/12 text-[#F43F5E]"
                            }`}
                          >
                            {t.direction}
                          </span>
                        </div>
                        <div
                          className={`font-mono tabular-nums font-semibold text-xs ${
                            isProfit ? "text-[#10B981]" : "text-[#F43F5E]"
                          }`}
                        >
                          {isProfit ? "+" : ""}${t.netPnl.toFixed(2)} ({t.rMultiple >= 0 ? "+" : ""}{t.rMultiple.toFixed(2)}R)
                        </div>
                      </div>

                      <TradeDates start={t.entryTimestamp} end={t.exitTimestamp} />
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#F3F4F6]">
                        <span>
                          ${t.entryPrice.toFixed(2)} → ${t.exitPrice.toFixed(2)}
                        </span>
                        <span className="text-[#8E95A2]">{t.holdingDurationHours.toFixed(1)}ч</span>
                      </div>

                      <details className="text-[11px] text-[#8E95A2] pt-1 border-t border-[#24272E]/60">
                        <summary className="cursor-pointer text-[#F59E0B] hover:underline">
                          Подробнее
                        </summary>
                        <div className="mt-2 space-y-1 text-xs">
                          <div className="flex justify-between">
                            <span>Причина выхода:</span>
                            <span className="text-[#F3F4F6]">{fmtExitReason(t.exitReason)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Комиссии + Слиппедж:</span>
                            <span className="text-[#F3F4F6] font-mono tabular-nums">
                              ${(t.fees + t.slippage).toFixed(2)}
                            </span>
                          </div>
                        </div>
                      </details>
                    </div>
                  );
                })}
            </div>

            {/* Desktop Table (>= md) */}
            <div className="hidden md:block overflow-x-auto max-h-72">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-[#131518]">
                  <tr className="border-b border-[#24272E] text-[#8E95A2] text-left">
                    <th className="pb-2 font-medium">Время</th>
                    <th className="pb-2 font-medium">Актив</th>
                    <th className="pb-2 font-medium">Тип</th>
                    <th className="pb-2 font-medium">Вход</th>
                    <th className="pb-2 font-medium">Выход</th>
                    <th className="pb-2 font-medium">Причина</th>
                    <th className="pb-2 font-medium">PnL</th>
                    <th className="pb-2 font-medium">R</th>
                    <th className="pb-2 font-medium">Комиссия + проскальзывание</th>
                    <th className="pb-2 font-medium text-right">Время в сделке</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#24272E]/70 font-mono tabular-nums text-[#F3F4F6]">
                  {account.tradeHistory
                    .slice()
                    .reverse()
                    .map((t) => (
                      <tr key={t.id} className="hover:bg-[#1A1D22]/60 transition-colors">
                        <td className="py-2 text-[#8E95A2]">
                          <TradeDates start={t.entryTimestamp} end={t.exitTimestamp} />
                        </td>
                        <td className="py-2 font-sans font-semibold">{t.asset}</td>
                        <td className="py-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              t.direction === "LONG"
                                ? "bg-[#10B981]/12 text-[#10B981]"
                                : "bg-[#F43F5E]/12 text-[#F43F5E]"
                            }`}
                          >
                            {t.direction}
                          </span>
                        </td>
                        <td className="py-2">${t.entryPrice.toFixed(2)}</td>
                        <td className="py-2">${t.exitPrice.toFixed(2)}</td>
                        <td className="py-2 font-sans text-[#8E95A2]">{fmtExitReason(t.exitReason)}</td>
                        <td
                          className={`py-2 font-semibold ${
                            t.netPnl >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                          }`}
                        >
                          {t.netPnl >= 0 ? "+" : ""}${t.netPnl.toFixed(2)}
                        </td>
                        <td
                          className={`py-2 font-semibold ${
                            t.rMultiple >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"
                          }`}
                        >
                          {t.rMultiple >= 0 ? "+" : ""}{t.rMultiple.toFixed(2)}R
                        </td>
                        <td className="py-2 text-[#8E95A2]">
                          ${(t.fees + t.slippage).toFixed(2)}
                        </td>
                        <td className="py-2 text-[#8E95A2] text-right">
                          {t.holdingDurationHours.toFixed(1)}ч
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="py-6 text-center text-xs text-[#8E95A2]">
            Сделок пока нет — история заполнится после закрытия первых позиций.
          </div>
        )}
      </div>

      <TradeArchive cycles={account?.archive} />

      <p className="text-[11px] text-[#7C8494] leading-relaxed">
        Симуляция работает на реальных свечах Binance с виртуальным балансом $10 000. Ордера на биржу не отправляются.
      </p>

      <ConfirmDialog
        open={confirmResetOpen}
        title="Сбросить цикл Пробой V2?"
        description="Демо-счёт вернётся к $10 000. Текущие сделки сохранятся в архив, а открытые позиции будут прерваны."
        confirmLabel="Сбросить цикл"
        variant="danger"
        busy={resetting}
        onConfirm={handleResetAccount}
        onCancel={() => setConfirmResetOpen(false)}
      />
      </div>
    </div>
  );
};
