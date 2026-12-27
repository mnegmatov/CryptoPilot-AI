"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, Brain, Download, OctagonX, Play, RefreshCw, Repeat, RotateCcw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { AiPilotCharts } from "./AiPilotCharts";
import { ExternalRadarPanel } from "./ExternalRadarPanel";
import { TradeArchive } from "@/components/paper/TradeArchive";
import { AutoClock } from "@/components/paper/AutoClock";
import { MetricTooltip } from "@/components/ui/MetricTooltip";
import { adminFetch } from "@/lib/admin-fetch";
import type { AiPilotAccount, AiPilotRuntimeStatus } from "@/core/ai-pilot/types";
import type { ExecutionReadinessStatus } from "@/core/execution/types";
import type { ExternalRadarSnapshot } from "@/core/external/types";

const money = (v: number) =>
  v.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const signedMoney = (v: number) =>
  (v >= 0.005 ? "+" : "") + money(Math.abs(v) < 0.005 ? 0 : v);

const pnlColor = (v: number) =>
  Math.abs(v) < 0.005 ? "text-[#F3F4F6]" : v > 0 ? "text-[#10B981]" : "text-[#F43F5E]";

const fmtDate = (ts?: number) =>
  ts ? new Date(ts).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" }) : "—";

const STATUS_META: Record<AiPilotRuntimeStatus, { label: string; cls: string }> = {
  ONLINE: { label: "ONLINE", cls: "bg-[#10B981]/15 text-[#10B981] border-[#10B981]/40" },
  WAITING: { label: "WAITING", cls: "bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40" },
  DEGRADED: { label: "DEGRADED", cls: "bg-[#F59E0B]/20 text-[#F59E0B] border-[#F59E0B]/50" },
  OFFLINE: { label: "OFFLINE", cls: "bg-[#F43F5E]/15 text-[#F43F5E] border-[#F43F5E]/40" },
  RISK_PAUSED: { label: "RISK PAUSED", cls: "bg-[#F43F5E]/20 text-[#F43F5E] border-[#F43F5E]/50" },
  MODEL_UNAVAILABLE: { label: "MODEL UNAVAILABLE", cls: "bg-[#F43F5E]/20 text-[#F43F5E] border-[#F43F5E]/50" },
};

const EXIT_REASON_RU: Record<string, string> = {
  STOP_LOSS: "Стоп-лосс",
  TRAILING_STOP: "Трейлинг-стоп",
  CHANNEL_EXIT: "Выход из канала",
  MANUAL_CLOSE: "Вручную",
};

type SubSection = "overview" | "radar" | "market" | "positions" | "history" | "decisions" | "charts";

interface ApiPayload {
  success: boolean;
  account: AiPilotAccount;
  fresh: boolean;
  modelMeta?: {
    version: string;
    kind: string;
    trainedAt: string;
    experimental: boolean;
    calibrated: boolean;
    threshold: number;
    oosPeriod?: string;
    metrics?: Record<string, number | string>;
    calibrationCurve?: Array<{ predicted: number; observed: number }>;
  } | null;
  challengerMeta?: {
    version: string;
    experimental: boolean;
    metrics?: Record<string, number | string>;
  } | null;
  research?: {
    baseCurve?: Array<{ t: number; eq: number }>;
    aiCurve?: Array<{ t: number; eq: number }>;
    calibrationCurve?: { bins?: Array<{ predicted: number; observed: number }> } | null;
  };
  externalRadar?: ExternalRadarSnapshot | null;
  error?: string;
}

export function AiPilotView() {
  const [data, setData] = useState<ApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<SubSection>("overview");
  const [busyAction, setBusyAction] = useState<null | "cycle" | "emergency_stop" | "rollback_model" | "reset" | "set_filter_mode">(null);
  const [executionStatus, setExecutionStatus] = useState<ExecutionReadinessStatus | null>(null);
  const [refreshingRadar, setRefreshingRadar] = useState(false);

  // Trade history filters
  const [fAsset, setFAsset] = useState("ALL");
  const [fDir, setFDir] = useState("ALL");
  const [fStrat, setFStrat] = useState("ALL");
  const [fResult, setFResult] = useState("ALL");
  const [fDays, setFDays] = useState("ALL");

  const load = useCallback(async () => {
    try {
      const [res, execRes] = await Promise.all([
        fetch("/api/ai-pilot", { cache: "no-store" }),
        fetch("/api/execution/status", { cache: "no-store" }).catch(() => null),
      ]);
      const json = (await res.json()) as ApiPayload;
      if (!res.ok || !json.success || !json.account) {
        throw new Error(json.error || "Не удалось загрузить состояние AI Pilot");
      }
      setData(json);
      if (execRes && execRes.ok) {
        const execJson = await execRes.json().catch(() => null);
        if (execJson?.success && execJson.readiness) {
          setExecutionStatus(execJson.readiness as ExecutionReadinessStatus);
        }
      }
      setError(null);
    } catch (e: any) {
      setError(e?.message || "Ошибка соединения с сервером");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (!document.hidden) void load();
    }, 15000);
    return () => clearInterval(t);
  }, [load]);

  const acc = data?.account;
  const trades = useMemo(() => acc?.tradeHistory ?? [], [acc]);

  const forwardStats = useMemo(() => {
    const decisions = acc?.decisions ?? [];
    const taken = decisions.filter((d) => d.action === "TAKEN").length;
    const rejectedList = decisions.filter((d) => d.action === "REJECTED");
    const savedLosses = rejectedList.filter((d) => d.counterfactual?.status === "LOSS").length;
    const missedWins = rejectedList.filter((d) => d.counterfactual?.status === "WIN").length;
    const pendingCf = rejectedList.filter((d) => d.counterfactual?.status === "PENDING").length;
    const evaluatedRs = rejectedList
      .filter((d) => d.counterfactual && d.counterfactual.status !== "PENDING" && typeof d.counterfactual.simulatedR === "number")
      .map((d) => d.counterfactual!.simulatedR as number);
    const avgCfR = evaluatedRs.length
      ? evaluatedRs.reduce((sum, r) => sum + r, 0) / evaluatedRs.length
      : null;
    return {
      taken,
      rejected: rejectedList.length,
      savedLosses,
      missedWins,
      pendingCf,
      avgCfR,
      evaluatedCount: evaluatedRs.length,
    };
  }, [acc?.decisions]);

  const handleRunCycle = useCallback(async () => {
    setBusyAction("cycle");
    try {
      const res = await adminFetch("/api/ai-pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cycle" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Не удалось выполнить цикл AI Pilot");
      }
      const nextStatus = json.cycleStatus ?? json.account?.status ?? "OK";
      toast.success(`Цикл AI Pilot выполнен (статус: ${String(nextStatus).toUpperCase()})`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Ошибка запуска цикла AI Pilot");
    } finally {
      setBusyAction(null);
    }
  }, [load]);

  const handleToggleEmergencyStop = useCallback(async () => {
    if (!acc) return;
    const enable = !acc.emergencyStop;
    if (enable && !window.confirm("Активировать Emergency Stop? Новые входы будут остановлены, открытые позиции продолжат сопровождаться.")) {
      return;
    }
    setBusyAction("emergency_stop");
    try {
      const res = await adminFetch("/api/ai-pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "emergency_stop",
          enabled: enable,
          reason: enable ? "Остановлено оператором из панели AI Pilot" : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Не удалось изменить Emergency Stop");
      }
      toast.success(enable ? "Emergency Stop активирован" : "Emergency Stop снят");
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Ошибка переключения Emergency Stop");
    } finally {
      setBusyAction(null);
    }
  }, [acc, load]);

  const handleSwitchModel = useCallback(async (targetVersion: "champion-v1" | "challenger-v1" | "challenger-v2") => {
    if (!acc || targetVersion === acc.activeModelVersion) return;
    if (!window.confirm(`Переключить активную модель AI Pilot с ${acc.activeModelVersion} на ${targetVersion}? История сделок сохранится.`)) {
      return;
    }
    setBusyAction("rollback_model");
    try {
      const res = await adminFetch("/api/ai-pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "rollback_model",
          targetVersion,
          reason: "Переключение из панели AI Pilot",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Не удалось переключить модель");
      }
      toast.success(`Активная модель переключена на ${targetVersion}`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Ошибка переключения модели");
    } finally {
      setBusyAction(null);
    }
  }, [acc, load]);

  const handleRefreshRadar = useCallback(async () => {
    setRefreshingRadar(true);
    try {
      const res = await fetch("/api/external-radar?refresh=1", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success || !json.radar) {
        throw new Error(json.error || "Не удалось обновить внешний радар");
      }
      setData((prev) => (prev ? { ...prev, externalRadar: json.radar as ExternalRadarSnapshot } : prev));
      toast.success(`Внешний радар обновлён (${json.radar.riskLevel})`);
    } catch (e: any) {
      toast.error(e?.message || "Ошибка обновления внешнего радара");
    } finally {
      setRefreshingRadar(false);
    }
  }, []);

  const handleToggleFilterMode = useCallback(async () => {
    if (!acc) return;
    const currentMode = acc.filterMode ?? "ml_filter";
    const nextMode = currentMode === "ml_filter" ? "ml_shadow_only" : "ml_filter";
    const label = nextMode === "ml_shadow_only" ? "Base + Regime (ML в тени)" : "ML-фильтр активен";
    if (!window.confirm(`Переключить режим фильтрации AI Pilot на «${label}»?`)) {
      return;
    }
    setBusyAction("set_filter_mode");
    try {
      const res = await adminFetch("/api/ai-pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set_filter_mode", filterMode: nextMode }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Не удалось переключить режим фильтра");
      }
      toast.success(`Режим фильтрации изменён: ${label}`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Ошибка переключения режима фильтра");
    } finally {
      setBusyAction(null);
    }
  }, [acc, load]);

  const handleReset = useCallback(async () => {
    if (!window.confirm("Сбросить виртуальный счёт AI Pilot к $10 000? Текущий цикл и сделки будут сохранены в архив.")) {
      return;
    }
    setBusyAction("reset");
    try {
      const res = await adminFetch("/api/ai-pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Не удалось сбросить счёт AI Pilot");
      }
      toast.success("Счёт AI Pilot сброшен к $10 000 (предыдущий цикл в архиве)");
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Ошибка сброса счёта");
    } finally {
      setBusyAction(null);
    }
  }, [load]);

  const filteredTrades = useMemo(() => {
    const now = Date.now();
    return trades.filter((t) => {
      if (fAsset !== "ALL" && t.asset !== fAsset) return false;
      if (fDir !== "ALL" && t.direction !== fDir) return false;
      if (fStrat !== "ALL" && t.strategy !== fStrat) return false;
      if (fResult === "WIN" && t.netPnl <= 0) return false;
      if (fResult === "LOSS" && t.netPnl > 0) return false;
      if (fDays !== "ALL") {
        const ms = Number(fDays) * 86_400_000;
        if (now - t.exitTimestamp > ms) return false;
      }
      return true;
    });
  }, [trades, fAsset, fDir, fStrat, fResult, fDays]);

  const exportCsv = () => {
    const header = [
      "ID", "Актив", "Направление", "Стратегия", "Вход", "Выход", "Цена входа", "Цена выхода",
      "Чистый PnL", "Комиссии", "Funding", "R-мультипликатор", "Режим", "Модель", "Оценка AI", "Причина выхода", "Часов",
    ];
    const rows = filteredTrades.map((t) => [
      t.id, t.asset, t.direction, t.strategy,
      new Date(t.entryTimestamp).toISOString(), new Date(t.exitTimestamp).toISOString(),
      t.entryPrice.toFixed(4), t.exitPrice.toFixed(4),
      t.netPnl.toFixed(2), t.fees.toFixed(2), t.funding.toFixed(4), t.rMultiple.toFixed(2),
      t.regimeAtEntry, t.modelVersion, t.aiScore.toFixed(4), t.exitReason, t.durationHours.toFixed(2),
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ai-pilot-trades-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#0C0D0F] text-xs text-[#8E95A2] p-8">
        Загрузка AI Pilot…
      </div>
    );
  }

  if (error && !acc) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[#0C0D0F] text-sm text-[#F43F5E] p-8 gap-3">
        <AlertTriangle className="h-6 w-6" />
        <p>{error}</p>
        <button
          type="button"
          onClick={load}
          className="px-4 py-2 rounded-md border border-[#323640] bg-[#131518] text-xs text-[#F3F4F6] hover:border-[#F59E0B]"
        >
          Повторить
        </button>
      </div>
    );
  }

  if (!acc) return null;

  const now = Date.now();
  const dayPnl = trades.filter((t) => now - t.exitTimestamp <= 86_400_000).reduce((s, t) => s + t.netPnl, 0);
  const weekPnl = trades.filter((t) => now - t.exitTimestamp <= 7 * 86_400_000).reduce((s, t) => s + t.netPnl, 0);
  const monthPnl = trades.filter((t) => now - t.exitTimestamp <= 30 * 86_400_000).reduce((s, t) => s + t.netPnl, 0);
  const totalProfit = acc.equity - acc.initialBalance;
  const totalRetPct = (totalProfit / acc.initialBalance) * 100;
  const closedRealized = trades.reduce((s, t) => s + t.netPnl, 0);
  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl <= 0);
  const winRate = trades.length ? (wins.length / trades.length) * 100 : null;
  const gp = wins.reduce((s, t) => s + t.netPnl, 0);
  const gl = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
  const profitFactor = gl > 0 ? gp / gl : gp > 0 ? 99.9 : null;
  const statusInfo = STATUS_META[acc.status] ?? STATUS_META.WAITING;
  const telemetries = Object.values(acc.telemetries ?? {});
  const uniqueAssets = [...new Set(trades.map((t) => t.asset))];
  const uniqueStrats = [...new Set(trades.map((t) => t.strategy))];
  const openRiskDollar = acc.positions.reduce((s, p) => s + p.riskDollar, 0);
  const openRiskPct = acc.equity > 0 ? (openRiskDollar / acc.equity) * 100 : 0;

  return (
    <div className="flex-1 overflow-y-auto terminal-panel-scroll bg-[#0C0D0F] min-h-0 w-full max-w-full min-w-0">
      <div className="mx-auto max-w-7xl p-3.5 sm:p-5 lg:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5 text-[#F3F4F6]">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[#24272E] pb-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Brain className="h-5 w-5 text-[#F59E0B] shrink-0" />
              <h1 className="text-lg font-semibold tracking-tight">AI Pilot · Бот №7</h1>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${statusInfo.cls}`}>
                {statusInfo.label}
              </span>
              {data?.modelMeta?.experimental !== false && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]">
                  EXPERIMENTAL
                </span>
              )}
              <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-[#24272E] bg-[#131518] text-[#8E95A2]">
                PAPER ONLY
              </span>
            </div>
            <p className="text-xs text-[#8E95A2]">
              Модель: <span className="font-mono text-[#CBD5E1]">{data?.modelMeta?.version ?? "не загружена"}</span>
              {" · "}Последняя проверка:{" "}
              <span className="font-mono text-[#CBD5E1]">{fmtDate(acc.lastSuccessfulCycleAt)}</span>
              {" · "}Циклов: <span className="font-mono text-[#CBD5E1]">{acc.cycleCount}</span>
              {acc.missedCyclesEstimate > 0 && (
                <span className="text-[#F59E0B]"> · пропущено ~{acc.missedCyclesEstimate}</span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
            <button
              type="button"
              onClick={handleRunCycle}
              disabled={busyAction !== null}
              className="min-h-[40px] px-3 flex items-center gap-1.5 rounded-md bg-[#F59E0B] hover:bg-[#F59E0B]/90 text-[#0C0D0F] font-semibold text-xs transition-colors disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {busyAction === "cycle" ? "Запуск…" : "Запустить цикл"}
            </button>
            <button
              type="button"
              onClick={handleToggleEmergencyStop}
              disabled={busyAction !== null}
              className={`min-h-[40px] px-3 flex items-center gap-1.5 rounded-md border text-xs font-medium transition-colors disabled:opacity-50 ${
                acc.emergencyStop
                  ? "bg-[#F43F5E]/20 border-[#F43F5E]/60 text-[#F43F5E] hover:bg-[#F43F5E]/30"
                  : "bg-[#131518] border-[#24272E] text-[#CBD5E1] hover:border-[#F43F5E]/60 hover:text-[#F43F5E]"
              }`}
            >
              <OctagonX className="h-3.5 w-3.5" />
              {acc.emergencyStop ? "Снять стоп" : "Emergency Stop"}
            </button>
            <button
              type="button"
              onClick={load}
              aria-label="Обновить AI Pilot"
              className="min-h-[40px] px-3 flex items-center gap-1.5 rounded-md bg-[#131518] hover:bg-[#1A1D22] border border-[#24272E] text-xs text-[#CBD5E1] transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Обновить
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#F59E0B]">
            Ошибка обновления: {error}. Показан последний сохранённый снимок.
          </div>
        )}

        {/* C. What the bot is doing right now */}
        <section className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#F59E0B]" />
              Что сейчас делает бот
            </h2>
            <span className="text-[11px] text-[#8E95A2]">
              Проверка каждые 10 мин · внутрибарный контроль стопов по 15m свечам
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[#E5E7EB]">{acc.statusMessageRu}</p>
          {(data?.externalRadar ?? acc.externalRadar) && (() => {
            const r = (data?.externalRadar ?? acc.externalRadar)!;
            const rCls = r.riskLevel === "CRITICAL"
              ? "border-[#F43F5E]/50 bg-[#F43F5E]/10 text-[#F43F5E]"
              : r.riskLevel === "ELEVATED"
                ? "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]"
                : "border-[#24272E] bg-[#0C0D0F] text-[#AEB6C3]";
            return (
              <div className={`flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-[11px] ${rCls}`}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-mono font-semibold">РАДАР: {r.riskLevel}</span>
                  <span>·</span>
                  <span>{r.summaryRu}</span>
                  {r.fearGreed.score !== null && (
                    <span className="font-mono text-[#CBD5E1]">· F&G {r.fearGreed.score}/100</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSection("radar")}
                  className="font-medium underline underline-offset-2 hover:text-[#F3F4F6] shrink-0"
                >
                  Подробнее
                </button>
              </div>
            );
          })()}
          <AutoClock lastUpdated={acc.lastSuccessfulCycleAt} />
          {telemetries.length > 0 && (
            <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3 pt-2 border-t border-[#24272E]">
              {telemetries.map((t) => (
                <p key={t.asset} className="text-[11px] leading-relaxed text-[#AEB6C3] border-l-2 border-[#323640] pl-2.5">
                  {t.humanSummaryRu}
                </p>
              ))}
            </div>
          )}
        </section>

        {/* Sub-navigation */}
        <div className="flex overflow-x-auto no-scrollbar gap-1.5 border-b border-[#24272E] pb-2">
          {(
            [
              ["overview", "Обзор"],
              ["radar", "Внешний радар"],
              ["market", `Состояние рынка (${telemetries.length})`],
              ["positions", `Позиции (${acc.positions.length})`],
              ["history", `История (${trades.length})`],
              ["decisions", `Журнал ИИ (${acc.decisions.length})`],
              ["charts", "Графики"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={`min-h-[38px] px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors border ${
                section === id
                  ? "bg-[#1A1D22] text-[#F59E0B] border-[#F59E0B]/40"
                  : "bg-[#131518] text-[#8E95A2] border-[#24272E] hover:text-[#F3F4F6]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* A. Overview */}
        {section === "overview" && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                { label: "Капитал (USDT)", value: `$${money(acc.equity)}`, cls: "text-[#F3F4F6]", tip: "Текущая виртуальная стоимость счёта с учётом открытых позиций, комиссий и funding." },
                { label: "Общая прибыль", value: `${signedMoney(totalProfit)} USDT`, cls: pnlColor(totalProfit), tip: "Разница между текущим капиталом и стартовыми 10 000 USDT." },
                { label: "Доходность", value: `${totalRetPct >= 0 ? "+" : ""}${totalRetPct.toFixed(2)}%`, cls: pnlColor(totalRetPct) },
                { label: "За день", value: signedMoney(dayPnl), cls: pnlColor(dayPnl) },
                { label: "За неделю", value: signedMoney(weekPnl), cls: pnlColor(weekPnl) },
                { label: "За месяц", value: signedMoney(monthPnl), cls: pnlColor(monthPnl) },
                { label: "Реализовано", value: signedMoney(closedRealized), cls: pnlColor(closedRealized) },
                { label: "Нереализовано", value: signedMoney(acc.unrealizedPnl), cls: pnlColor(acc.unrealizedPnl) },
                { label: "Текущая просадка", value: `${acc.currentDrawdownPct.toFixed(2)}%`, cls: acc.currentDrawdownPct > 5 ? "text-[#F43F5E]" : "text-[#F3F4F6]", tip: "Снижение капитала от исторического пика текущего цикла." },
                { label: "Макс. просадка", value: `${acc.maxDrawdownPct.toFixed(2)}%`, cls: acc.maxDrawdownPct > 8 ? "text-[#F43F5E]" : "text-[#F3F4F6]", tip: "Лимит Risk Manager: 10% (при достижении новые входы останавливаются)." },
                { label: "Открытых позиций", value: `${acc.positions.length} / 2`, cls: "text-[#F3F4F6]" },
                { label: "Закрытых сделок", value: `${trades.length}`, cls: "text-[#F3F4F6]" },
                { label: "Винрейт", value: winRate === null ? "Недостаточно данных" : `${winRate.toFixed(1)}%`, cls: "text-[#F3F4F6]" },
                { label: "Profit Factor", value: profitFactor === null ? "—" : profitFactor.toFixed(2), cls: "text-[#F3F4F6]", tip: "Отношение суммы прибылей к модулю суммы убытков. Значение > 1,3 считается устойчивым ориентиром." },
                { label: "Открытый риск", value: `${openRiskPct.toFixed(2)}% / 1,00%`, cls: "text-[#F59E0B]", tip: "Совокупный риск открытых позиций до стоп-лосса. Жёсткий лимит — 1,0% капитала." },
              ].map((m) => (
                <div key={m.label} className="rounded-lg border border-[#24272E] bg-[#131518] p-3">
                  <div className="text-[11px] text-[#8E95A2] flex items-center">
                    <span>{m.label}</span>
                    {m.tip && <MetricTooltip title={m.label} text={m.tip} />}
                  </div>
                  <div className={`font-mono tabular-nums text-sm font-semibold mt-1 ${m.cls}`}>{m.value}</div>
                </div>
              ))}
            </div>

            {/* Risk Manager & Model Monitoring */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2 text-xs">
                <h3 className="text-[13px] font-semibold flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#10B981]" />
                  Независимый Risk Manager (нельзя отключить моделью)
                </h3>
                <div className="grid grid-cols-2 gap-y-1.5 gap-x-4 text-[#AEB6C3] pt-1">
                  <span>Базовый / макс. риск</span><span className="font-mono text-[#F3F4F6] text-right">0,25% / 0,50%</span>
                  <span>Совокупный риск</span><span className="font-mono text-[#F3F4F6] text-right">макс. 1,00%</span>
                  <span>Позиции / плечо</span><span className="font-mono text-[#F3F4F6] text-right">макс. 2 / без плеча</span>
                  <span>Дневной / недельный стоп</span><span className="font-mono text-[#F3F4F6] text-right">1,5% / 4,0%</span>
                  <span>Корреляционный контроль</span><span className="font-mono text-[#F3F4F6] text-right">блок ≥0,90 / ×0,65 ≥0,75</span>
                  <span>Лимит макс. просадки</span><span className="font-mono text-[#F3F4F6] text-right">10,0%</span>
                  <span>Комиссии / проскальзывание / funding</span>
                  <span className="font-mono text-[#F3F4F6] text-right">
                    ${money(acc.feesPaid)} / ${money(acc.slippagePaid)} / ${acc.fundingPaid.toFixed(2)}
                  </span>
                  <span>Режим исполнения</span>
                  <span className="font-mono text-[#10B981] text-right">
                    {executionStatus ? executionStatus.statusLabelRu : "PAPER ONLY (live заблокирован)"}
                  </span>
                </div>
                {executionStatus && (
                  <p className="text-[11px] text-[#8E95A2] pt-2 border-t border-[#24272E]">
                    Адаптер Binance Testnet готов · ключи Testnet:{" "}
                    <span className={executionStatus.testnetConfigured ? "text-[#10B981]" : "text-[#F59E0B]"}>
                      {executionStatus.testnetConfigured ? "заданы" : "не заданы"}
                    </span>
                    {" · "}live-торговля заблокирована на уровне кода.
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2 text-xs">
                <h3 className="text-[13px] font-semibold">Мониторинг модели · Champion / Challenger</h3>
                <div className="grid grid-cols-2 gap-y-1.5 gap-x-4 text-[#AEB6C3] pt-1">
                  <span>Активная модель</span><span className="font-mono text-[#F59E0B] text-right">{acc.activeModelVersion}</span>
                  <span>Режим фильтрации</span>
                  <span className={`font-mono text-right ${(acc.filterMode ?? "ml_filter") === "ml_shadow_only" ? "text-[#38BDF8]" : "text-[#10B981]"}`}>
                    {(acc.filterMode ?? "ml_filter") === "ml_shadow_only" ? "Base + Regime (ML в тени)" : "ML-фильтр активен"}
                  </span>
                  <span>Статус калибровки</span>
                  <span className="font-mono text-[#F3F4F6] text-right">
                    {data?.modelMeta?.calibrated ? "Откалибрована" : "Не откалибрована (score only)"}
                  </span>
                  <span>Дрейф признаков</span>
                  <span className={`font-mono text-right ${acc.drift?.featureDriftStatus === "DRIFT" ? "text-[#F43F5E]" : acc.drift?.featureDriftStatus === "WATCH" ? "text-[#F59E0B]" : "text-[#10B981]"}`}>
                    {acc.drift?.featureDriftStatus ?? "OK"} (max Z={acc.drift?.maxZScore ?? 0})
                  </span>
                  <span>Теневой Challenger</span>
                  <span className="font-mono text-[#F3F4F6] text-right">
                    {acc.challengerSummary.shadowObservations} набл. · совп. {acc.challengerSummary.agreementRatePct ?? "—"}%
                  </span>
                  <span>OOS AUC / Brier</span>
                  <span className="font-mono text-[#F3F4F6] text-right">
                    {data?.modelMeta?.metrics?.oos_auc ?? "—"} / {data?.modelMeta?.metrics?.oos_brier ?? "—"}
                  </span>
                </div>
                <p className="text-[11px] text-[#8E95A2] pt-1">
                  {data?.modelMeta?.experimental
                    ? "Модель помечена EXPERIMENTAL: пока не прошла все исследовательские критерии (PF>1,3, устойчивость OOS, макс. просадка≤10%). Работает в режиме наблюдения на демо-счёте."
                    : "Модель соответствует базовым критериям валидации и продолжает наблюдаться в forward-тесте."}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#24272E]">
                  <div className="flex items-center gap-1.5">
                    <Repeat className="h-3.5 w-3.5 text-[#8E95A2]" />
                    <select
                      value={acc.activeModelVersion}
                      onChange={(e) => handleSwitchModel(e.target.value as "champion-v1" | "challenger-v1" | "challenger-v2")}
                      disabled={busyAction !== null}
                      aria-label="Активная модель AI Pilot"
                      className="min-h-[34px] px-2 rounded border border-[#323640] bg-[#1A1D22] text-[11px] font-mono text-[#CBD5E1] focus:border-[#F59E0B] focus:outline-none disabled:opacity-50"
                    >
                      <option value="champion-v1">champion-v1 (Price)</option>
                      <option value="challenger-v1">challenger-v1 (RF)</option>
                      <option value="challenger-v2">challenger-v2 (External)</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleFilterMode}
                    disabled={busyAction !== null}
                    className="min-h-[34px] px-2.5 flex items-center gap-1.5 rounded border border-[#323640] bg-[#1A1D22] hover:border-[#38BDF8]/60 text-[11px] text-[#CBD5E1] transition-colors disabled:opacity-50"
                  >
                    {(acc.filterMode ?? "ml_filter") === "ml_shadow_only"
                      ? "Включить ML-фильтр"
                      : "ML в тень (Base+Regime)"}
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    disabled={busyAction !== null}
                    className="min-h-[34px] px-2.5 flex items-center gap-1.5 rounded border border-[#F43F5E]/35 bg-[#131518] hover:bg-[#F43F5E]/15 text-[11px] text-[#F43F5E] transition-colors disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Сбросить цикл (в архив)
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* External Radar */}
        {section === "radar" && (
          <ExternalRadarPanel
            radar={data?.externalRadar ?? acc.externalRadar ?? null}
            onRefresh={handleRefreshRadar}
            refreshing={refreshingRadar}
          />
        )}

        {/* B. Market State */}
        {section === "market" && (
          <div className="rounded-lg border border-[#24272E] bg-[#131518] overflow-x-auto">
            {telemetries.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#8E95A2]">
                Ожидание первого серверного цикла для заполнения телеметрии рынка.
              </div>
            ) : (
              <table className="w-full text-xs text-left min-w-[920px]">
                <thead className="border-b border-[#24272E] text-[11px] text-[#8E95A2]">
                  <tr>
                    <th className="p-3">Актив</th>
                    <th className="p-3">Цена</th>
                    <th className="p-3">Режим</th>
                    <th className="p-3">NATR / Объём</th>
                    <th className="p-3">EMA20 / 50 / 200</th>
                    <th className="p-3">RSI / ADX / ATR</th>
                    <th className="p-3">Стратегия / Решение</th>
                    <th className="p-3">Оценка</th>
                    <th className="p-3">Условие / Причина</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#24272E]/70">
                  {telemetries.map((t) => (
                    <tr key={t.asset} className="hover:bg-[#1A1D22]/50">
                      <td className="p-3 font-semibold">{t.asset.replace("USDT", "")}</td>
                      <td className="p-3 font-mono tabular-nums">${money(t.price)}</td>
                      <td className="p-3">
                        <span className="text-[11px] text-[#CBD5E1]">{t.regimeLabelRu}</span>
                        <div className="text-[10px] font-mono text-[#8E95A2]">{t.regime}</div>
                      </td>
                      <td className="p-3 font-mono tabular-nums">
                        <div>{t.volatilityNatrPct.toFixed(2)}% / {t.volumeRatio.toFixed(2)}×</div>
                        {typeof t.fundingRatePct === "number" && (
                          <div className="text-[10px] text-[#8E95A2]">Funding: {t.fundingRatePct >= 0 ? "+" : ""}{t.fundingRatePct.toFixed(4)}%</div>
                        )}
                      </td>
                      <td className="p-3 font-mono tabular-nums text-[11px] text-[#AEB6C3]">
                        {money(t.ema20)} / {money(t.ema50)} / {money(t.ema200)}
                      </td>
                      <td className="p-3 font-mono tabular-nums">
                        {t.rsi14} / {t.adx14} / {t.atr14.toFixed(2)}
                      </td>
                      <td className="p-3">
                        <div className="font-medium">{t.selectedStrategy}</div>
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${t.action === "LONG" ? "border-[#10B981]/40 text-[#10B981]" : t.action === "SHORT" ? "border-[#F43F5E]/40 text-[#F43F5E]" : "border-[#323640] text-[#8E95A2]"}`}>
                          {t.action}
                        </span>
                      </td>
                      <td className="p-3 font-mono tabular-nums">
                        {t.winProbability !== null
                          ? `${(t.winProbability * 100).toFixed(1)}%`
                          : t.modelScore !== null
                            ? `${(t.modelScore * 100).toFixed(1)}% (не кал.)`
                            : "—"}
                      </td>
                      <td className="p-3 max-w-[260px] text-[11px] text-[#AEB6C3]">
                        {t.reasonRu}
                        {t.distanceToLevelPct !== null && (
                          <div className="text-[#F59E0B] font-mono mt-0.5">
                            До ориентира: {t.distanceToLevelPct.toFixed(2)}%
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* D. Open Positions */}
        {section === "positions" && (
          <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4">
            {acc.positions.length === 0 ? (
              <p className="text-xs text-[#8E95A2] py-6 text-center">Открытых позиций нет — AI Pilot находится в ожидании качественного сигнала.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left min-w-[880px]">
                  <thead className="border-b border-[#24272E] text-[11px] text-[#8E95A2]">
                    <tr>
                      <th className="p-2.5">Актив / Сторона</th>
                      <th className="p-2.5">Вход</th>
                      <th className="p-2.5">Текущая</th>
                      <th className="p-2.5">Размер</th>
                      <th className="p-2.5">Стоп / Трейлинг</th>
                      <th className="p-2.5">Риск</th>
                      <th className="p-2.5">PnL</th>
                      <th className="p-2.5">Комиссии / Funding</th>
                      <th className="p-2.5">Стратегия и причина</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#24272E]/70">
                    {acc.positions.map((p) => (
                      <tr key={p.id}>
                        <td className="p-2.5">
                          <div className="font-semibold">{p.asset} · {p.direction}</div>
                          <div className="text-[10px] text-[#8E95A2]">{fmtDate(p.entryTimestamp)}</div>
                        </td>
                        <td className="p-2.5 font-mono tabular-nums">${money(p.entryPrice)}</td>
                        <td className="p-2.5 font-mono tabular-nums">${money(p.currentPrice)}</td>
                        <td className="p-2.5 font-mono tabular-nums">{p.qty} (${money(p.notional)})</td>
                        <td className="p-2.5 font-mono tabular-nums text-[#F43F5E]">
                          ${money(p.stopPrice)}
                          {p.trailingStopPrice && <div className="text-[10px] text-[#F59E0B]">тр. ${money(p.trailingStopPrice)}</div>}
                        </td>
                        <td className="p-2.5 font-mono tabular-nums">{p.riskPercent}% (${money(p.riskDollar)})</td>
                        <td className={`p-2.5 font-mono tabular-nums font-semibold ${pnlColor(p.unrealizedPnl)}`}>
                          {signedMoney(p.unrealizedPnl)} ({p.unrealizedPnlPercent.toFixed(2)}%)
                        </td>
                        <td className="p-2.5 font-mono tabular-nums text-[#AEB6C3]">
                          ${money(p.openFee)} / ${p.fundingAccrued.toFixed(3)}
                        </td>
                        <td className="p-2.5 max-w-[240px] text-[11px] text-[#AEB6C3]">
                          <b className="text-[#F3F4F6]">{p.strategy}</b> · {p.entryReason}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* E. Trade History + Filters + CSV Export */}
        {section === "history" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#24272E] bg-[#131518] p-3 text-xs">
              <select value={fDays} onChange={(e) => setFDays(e.target.value)} className="bg-[#0C0D0F] border border-[#24272E] rounded px-2 py-1.5 text-xs">
                <option value="ALL">Весь период</option>
                <option value="1">24 часа</option>
                <option value="7">7 дней</option>
                <option value="30">30 дней</option>
                <option value="90">90 дней</option>
              </select>
              <select value={fAsset} onChange={(e) => setFAsset(e.target.value)} className="bg-[#0C0D0F] border border-[#24272E] rounded px-2 py-1.5 text-xs">
                <option value="ALL">Все активы</option>
                {uniqueAssets.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              <select value={fDir} onChange={(e) => setFDir(e.target.value)} className="bg-[#0C0D0F] border border-[#24272E] rounded px-2 py-1.5 text-xs">
                <option value="ALL">LONG и SHORT</option>
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
              <select value={fStrat} onChange={(e) => setFStrat(e.target.value)} className="bg-[#0C0D0F] border border-[#24272E] rounded px-2 py-1.5 text-xs">
                <option value="ALL">Все стратегии</option>
                {uniqueStrats.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select value={fResult} onChange={(e) => setFResult(e.target.value)} className="bg-[#0C0D0F] border border-[#24272E] rounded px-2 py-1.5 text-xs">
                <option value="ALL">Любой результат</option>
                <option value="WIN">Прибыльные</option>
                <option value="LOSS">Убыточные</option>
              </select>
              <button
                type="button"
                onClick={exportCsv}
                disabled={filteredTrades.length === 0}
                className="ml-auto flex items-center gap-1.5 rounded border border-[#323640] bg-[#1A1D22] px-3 py-1.5 text-xs text-[#F3F4F6] hover:border-[#F59E0B] disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                Экспорт CSV
              </button>
            </div>

            <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 overflow-x-auto">
              {filteredTrades.length === 0 ? (
                <p className="text-xs text-[#8E95A2] py-6 text-center">Завершённых сделок по выбранным фильтрам пока нет.</p>
              ) : (
                <table className="w-full text-xs text-left min-w-[920px]">
                  <thead className="border-b border-[#24272E] text-[11px] text-[#8E95A2]">
                    <tr>
                      <th className="p-2.5">Актив / Сторона</th>
                      <th className="p-2.5">Открытие / Закрытие</th>
                      <th className="p-2.5">Цены</th>
                      <th className="p-2.5">PnL (USDT)</th>
                      <th className="p-2.5">Комиссии / Funding</th>
                      <th className="p-2.5">Режим / Модель</th>
                      <th className="p-2.5">Причина выхода</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#24272E]/70">
                    {filteredTrades.map((t) => (
                      <tr key={t.id}>
                        <td className="p-2.5 font-semibold">{t.asset} · {t.direction}</td>
                        <td className="p-2.5 text-[11px] text-[#AEB6C3] font-mono">
                          <div>{fmtDate(t.entryTimestamp)}</div>
                          <div>{fmtDate(t.exitTimestamp)} ({t.durationHours}ч)</div>
                        </td>
                        <td className="p-2.5 font-mono tabular-nums">${money(t.entryPrice)} → ${money(t.exitPrice)}</td>
                        <td className={`p-2.5 font-mono tabular-nums font-semibold ${pnlColor(t.netPnl)}`}>
                          {signedMoney(t.netPnl)} ({t.rMultiple.toFixed(2)}R)
                        </td>
                        <td className="p-2.5 font-mono tabular-nums text-[#AEB6C3]">
                          ${money(t.fees)} / ${t.funding.toFixed(3)}
                        </td>
                        <td className="p-2.5 text-[11px] text-[#AEB6C3]">
                          {t.regimeAtEntry} · {t.modelVersion} ({(t.aiScore * 100).toFixed(1)}%)
                        </td>
                        <td className="p-2.5 text-[11px]">{EXIT_REASON_RU[t.exitReason] ?? t.exitReason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <TradeArchive cycles={acc.archive} />
          </div>
        )}

        {/* F. AI Decision Journal (including rejected + counterfactual) */}
        {section === "decisions" && (
          <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-4">
            <div className="space-y-2.5">
              <h2 className="text-[13px] font-semibold">Эффективность AI-фильтра (Forward)</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                <div className="rounded border border-[#24272E] bg-[#0C0D0F] p-2.5">
                  <div className="text-[10px] text-[#8E95A2]">Принято / Отклонено</div>
                  <div className="font-mono tabular-nums text-xs font-semibold mt-0.5">
                    <span className="text-[#10B981]">{forwardStats.taken}</span>
                    {" / "}
                    <span className="text-[#F59E0B]">{forwardStats.rejected}</span>
                  </div>
                </div>
                <div className="rounded border border-[#24272E] bg-[#0C0D0F] p-2.5">
                  <div className="text-[10px] text-[#8E95A2]">Спасено (CF убыток)</div>
                  <div className="font-mono tabular-nums text-xs font-semibold text-[#10B981] mt-0.5">
                    {forwardStats.savedLosses}
                  </div>
                </div>
                <div className="rounded border border-[#24272E] bg-[#0C0D0F] p-2.5">
                  <div className="text-[10px] text-[#8E95A2]">Упущено (CF прибыль)</div>
                  <div className="font-mono tabular-nums text-xs font-semibold text-[#F43F5E] mt-0.5">
                    {forwardStats.missedWins}
                  </div>
                </div>
                <div className="rounded border border-[#24272E] bg-[#0C0D0F] p-2.5">
                  <div className="text-[10px] text-[#8E95A2]">В оценке (48ч) / Ср. CF R</div>
                  <div className="font-mono tabular-nums text-xs font-semibold mt-0.5">
                    {forwardStats.pendingCf} /{" "}
                    <span className={forwardStats.avgCfR === null ? "text-[#8E95A2]" : forwardStats.avgCfR <= 0 ? "text-[#10B981]" : "text-[#F43F5E]"}>
                      {forwardStats.avgCfR === null ? "—" : `${forwardStats.avgCfR > 0 ? "+" : ""}${forwardStats.avgCfR.toFixed(2)}R`}
                    </span>
                  </div>
                </div>
                <div className="rounded border border-[#24272E] bg-[#0C0D0F] p-2.5">
                  <div className="text-[10px] text-[#8E95A2]">Совпадение с Challenger</div>
                  <div className="font-mono tabular-nums text-xs font-semibold text-[#CBD5E1] mt-0.5">
                    {acc.challengerSummary.agreementRatePct !== null
                      ? `${acc.challengerSummary.agreementRatePct}%`
                      : "—"}
                  </div>
                </div>
              </div>
            </div>

            <h2 className="text-[13px] font-semibold">Журнал решений ИИ (принятые и отклонённые сигналы)</h2>
            {acc.decisions.length === 0 ? (
              <p className="text-xs text-[#8E95A2] py-6 text-center">Решений пока не зафиксировано. Журнал заполняется автоматически при поступлении торговых сигналов.</p>
            ) : (
              <div className="space-y-2.5">
                {acc.decisions.slice(0, 80).map((d) => (
                  <div key={d.id} className="rounded border border-[#24272E] bg-[#0C0D0F] p-3 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${d.action === "TAKEN" ? "border-[#10B981]/40 text-[#10B981] bg-[#10B981]/10" : "border-[#F59E0B]/40 text-[#F59E0B] bg-[#F59E0B]/10"}`}>
                          {d.action === "TAKEN" ? "ПРИНЯТ" : "ОТКЛОНЁН"}
                        </span>
                        <b>{d.asset} · {d.proposedDirection}</b>
                        <span className="text-[#8E95A2]">{d.strategy}</span>
                        <span className="text-[11px] font-mono text-[#8E95A2]">{d.regime}</span>
                      </div>
                      <span className="text-[11px] font-mono text-[#8E95A2]">{fmtDate(d.timestamp)}</span>
                    </div>
                    <p className="text-[#CBD5E1]">{d.reasonRu}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#8E95A2] font-mono">
                      <span>
                        {d.calibrated && d.winProbability !== null
                          ? `Вероятность (кал.): ${(d.winProbability * 100).toFixed(1)}% (raw ${d.aiScore !== null ? `${(d.aiScore * 100).toFixed(1)}%` : "—"})`
                          : `Оценка: ${d.aiScore !== null ? `${(d.aiScore * 100).toFixed(1)}% (не кал.)` : "—"}`}
                      </span>
                      <span>Риск: {d.riskPercentPlanned.toFixed(2)}%</span>
                      <span>Модель: {d.modelVersion}</span>
                      {d.challengerWouldTake !== undefined && (
                        <span>Challenger: {d.challengerWouldTake ? "вход" : "пропуск"}</span>
                      )}
                      {d.counterfactual && (
                        <span className={d.counterfactual.status === "WIN" ? "text-[#10B981]" : d.counterfactual.status === "LOSS" ? "text-[#F43F5E]" : "text-[#8E95A2]"}>
                          Симуляция пропуска: {d.counterfactual.status === "PENDING" ? "в процессе (48ч)" : `${d.counterfactual.simulatedR ?? 0}R`}
                        </span>
                      )}
                    </div>
                    {d.factors.length > 0 && (
                      <div className="text-[11px] text-[#8E95A2]">Факторы: {d.factors.join(" · ")}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* G. Charts */}
        {section === "charts" && (
          <AiPilotCharts
            snapshots={acc.snapshots}
            trades={trades}
            baseCurve={data?.research?.baseCurve ?? []}
            aiCurve={data?.research?.aiCurve ?? []}
            calibrationCurve={data?.modelMeta?.calibrationCurve ?? data?.research?.calibrationCurve?.bins ?? []}
          />
        )}
      </div>
    </div>
  );
}
