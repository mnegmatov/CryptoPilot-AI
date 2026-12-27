"use client";

import React from "react";
import { AlertTriangle, Calendar, ExternalLink, Newspaper, Radar, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import type { AssetDerivativesMetrics, ExternalRadarSnapshot, ExternalRiskLevel } from "@/core/external/types";

const LEVEL_META: Record<ExternalRiskLevel, { label: string; cls: string; borderCls: string }> = {
  NORMAL: {
    label: "NORMAL · Штатный режим",
    cls: "bg-[#10B981]/15 text-[#10B981] border-[#10B981]/40",
    borderCls: "border-[#10B981]/30",
  },
  ELEVATED: {
    label: "ELEVATED · Риск ×0.5",
    cls: "bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/40",
    borderCls: "border-[#F59E0B]/40",
  },
  CRITICAL: {
    label: "CRITICAL · Входы заблокированы",
    cls: "bg-[#F43F5E]/20 text-[#F43F5E] border-[#F43F5E]/50",
    borderCls: "border-[#F43F5E]/50",
  },
};

const CROWD_META: Record<AssetDerivativesMetrics["crowdingSignal"], { label: string; cls: string }> = {
  OVERHEATED_LONG: { label: "Перегрев LONG", cls: "text-[#F43F5E]" },
  OVERHEATED_SHORT: { label: "Перегрев SHORT", cls: "text-[#F59E0B]" },
  NEUTRAL: { label: "Нейтрально", cls: "text-[#10B981]" },
  UNAVAILABLE: { label: "Нет данных", cls: "text-[#8E95A2]" },
};

const fmtOiUsd = (v: number | null) => {
  if (v === null) return "—";
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  return `$${v.toLocaleString("ru-RU", { maximumFractionDigits: 0 })}`;
};

const fmtNewsTime = (ts: number) =>
  new Date(ts).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function ExternalRadarPanel({
  radar,
  onRefresh,
  refreshing,
}: {
  radar: ExternalRadarSnapshot | null;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  if (!radar) {
    return (
      <div className="rounded-lg border border-[#24272E] bg-[#131518] p-6 text-center space-y-3">
        <Radar className="h-6 w-6 text-[#8E95A2] mx-auto" />
        <p className="text-xs text-[#8E95A2]">Внешний радар ещё не загружен.</p>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="px-3 py-2 rounded-md border border-[#323640] bg-[#1A1D22] text-xs text-[#F3F4F6] hover:border-[#F59E0B] disabled:opacity-50"
        >
          {refreshing ? "Загрузка…" : "Загрузить радар"}
        </button>
      </div>
    );
  }

  const levelMeta = LEVEL_META[radar.riskLevel];
  const nextMacro = radar.activeMacroGuard ?? radar.macroEvents[0] ?? null;
  const derivList = Object.values(radar.derivatives ?? {});

  return (
    <div className="space-y-4">
      {/* Status Banner */}
      <div className={`rounded-lg border bg-[#131518] p-4 space-y-2.5 ${levelMeta.borderCls}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {radar.riskLevel === "CRITICAL" ? (
              <ShieldAlert className="h-4 w-4 text-[#F43F5E]" />
            ) : radar.riskLevel === "ELEVATED" ? (
              <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-[#10B981]" />
            )}
            <h2 className="text-[13px] font-semibold">Внешний радар (Новости · Макро · Деривативы)</h2>
            <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${levelMeta.cls}`}>
              {levelMeta.label}
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded border border-[#24272E] bg-[#0C0D0F] text-[#8E95A2]">
              {radar.classifierSource === "gemini" ? "Gemini 2.5 Flash" : "Детерминированный"}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="min-h-[34px] px-2.5 flex items-center gap-1.5 rounded border border-[#323640] bg-[#1A1D22] hover:border-[#F59E0B]/60 text-[11px] text-[#CBD5E1] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Обновление…" : "Обновить радар"}
          </button>
        </div>

        <p className="text-xs text-[#E5E7EB] leading-relaxed">{radar.summaryRu}</p>
        {radar.reasonsRu.length > 0 && (
          <ul className="space-y-1 text-[11px] text-[#AEB6C3] list-disc list-inside">
            {radar.reasonsRu.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        )}
        <p className="text-[10px] font-mono text-[#6B7280]">
          Снимок: {fmtNewsTime(radar.fetchedAt)} · Множитель риска: {radar.riskMultiplier.toFixed(1)}×
          {radar.blockNewEntries && radar.blockedAssets.length > 0
            ? ` · Блок: ${radar.blockedAssets.join(", ")}`
            : ""}
        </p>
      </div>

      {/* 4 KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-3">
          <div className="text-[11px] text-[#8E95A2]">Множитель риска</div>
          <div className={`font-mono tabular-nums text-sm font-semibold mt-1 ${radar.riskMultiplier === 0 ? "text-[#F43F5E]" : radar.riskMultiplier < 1 ? "text-[#F59E0B]" : "text-[#10B981]"}`}>
            {radar.riskMultiplier.toFixed(1)}×
          </div>
          <div className="text-[10px] text-[#8E95A2] mt-0.5">
            {radar.blockNewEntries ? "Новые входы на паузе" : radar.riskMultiplier < 1 ? "Риск снижен вдвое" : "Полный базовый риск"}
          </div>
        </div>

        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-3">
          <div className="text-[11px] text-[#8E95A2]">Сентимент новостей</div>
          <div className={`font-mono tabular-nums text-sm font-semibold mt-1 ${radar.sentimentScore > 0.15 ? "text-[#10B981]" : radar.sentimentScore < -0.15 ? "text-[#F43F5E]" : "text-[#F3F4F6]"}`}>
            {radar.sentimentScore >= 0 ? "+" : ""}
            {radar.sentimentScore.toFixed(2)}
          </div>
          <div className="text-[10px] text-[#8E95A2] mt-0.5">Шкала −1.00 (паника) .. +1.00</div>
        </div>

        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-3">
          <div className="text-[11px] text-[#8E95A2]">Fear & Greed</div>
          <div className="font-mono tabular-nums text-sm font-semibold mt-1 text-[#F3F4F6]">
            {radar.fearGreed.score !== null ? `${radar.fearGreed.score} / 100` : "Нет данных"}
          </div>
          <div className="text-[10px] text-[#8E95A2] mt-0.5">{radar.fearGreed.sentiment ?? "—"}</div>
        </div>

        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-3">
          <div className="text-[11px] text-[#8E95A2] flex items-center gap-1">
            <Calendar className="h-3 w-3" />
            Ближайшее макро-событие
          </div>
          {nextMacro ? (
            <>
              <div className={`font-mono tabular-nums text-sm font-semibold mt-1 ${nextMacro.inGuardWindow ? "text-[#F59E0B]" : "text-[#F3F4F6]"}`}>
                {nextMacro.category} · {nextMacro.hoursUntil >= 0 ? `через ${nextMacro.hoursUntil}ч` : "идёт"}
              </div>
              <div className="text-[10px] text-[#8E95A2] mt-0.5 truncate">{nextMacro.title}</div>
            </>
          ) : (
            <>
              <div className="font-mono text-sm font-semibold mt-1 text-[#F3F4F6]">Спокойно</div>
              <div className="text-[10px] text-[#8E95A2] mt-0.5">Нет FOMC/CPI/NFP в ближайшие 21 дн.</div>
            </>
          )}
        </div>
      </div>

      {/* Derivatives: Mobile cards + Desktop table */}
      <div className="rounded-lg border border-[#24272E] bg-[#131518] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#24272E] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[12px] font-semibold">Деривативы Binance Futures (4H)</h3>
          <span className="text-[10px] text-[#8E95A2]">Публичные данные без API-ключа</span>
        </div>
        {derivList.length === 0 ? (
          <div className="p-4 text-xs text-[#8E95A2]">Данные деривативов временно недоступны.</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-[#24272E]/70">
              {derivList.map((d) => {
                const crowd = CROWD_META[d.crowdingSignal] ?? CROWD_META.UNAVAILABLE;
                return (
                  <div key={d.symbol} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#F3F4F6] text-sm">{d.symbol.replace("USDT", "")}</span>
                      <span className={`text-[11px] font-medium ${crowd.cls}`}>{crowd.label}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="text-[#8E95A2] block">Open Interest</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">{fmtOiUsd(d.openInterestUsd)}</span>
                      </div>
                      <div className="text-right">
                        <span className="text-[#8E95A2] block">Изм. OI (4H)</span>
                        <span className={`font-mono tabular-nums ${d.oiChange4hPct === null ? "text-[#8E95A2]" : d.oiChange4hPct >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"}`}>
                          {d.oiChange4hPct === null ? "—" : `${d.oiChange4hPct >= 0 ? "+" : ""}${d.oiChange4hPct.toFixed(2)}%`}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#8E95A2] block">Top L/S Ratio</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">{d.topLongShortRatio !== null ? d.topLongShortRatio.toFixed(2) : "—"}</span>
                      </div>
                      <div className="text-right">
                        <span className="text-[#8E95A2] block">Taker Buy/Sell</span>
                        <span className="font-mono tabular-nums text-[#F3F4F6]">{d.takerBuySellRatio !== null ? d.takerBuySellRatio.toFixed(2) : "—"}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left min-w-[620px]">
                <thead className="border-b border-[#24272E] text-[11px] text-[#8E95A2]">
                  <tr>
                    <th className="p-3">Актив</th>
                    <th className="p-3">Open Interest</th>
                    <th className="p-3">Изм. OI (4H)</th>
                    <th className="p-3">Top L/S Ratio</th>
                    <th className="p-3">Taker Buy/Sell</th>
                    <th className="p-3">Сигнал толпы</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#24272E]/70">
                  {derivList.map((d) => {
                    const crowd = CROWD_META[d.crowdingSignal] ?? CROWD_META.UNAVAILABLE;
                    return (
                      <tr key={d.symbol} className="hover:bg-[#1A1D22]/40">
                        <td className="p-3 font-semibold">{d.symbol.replace("USDT", "")}</td>
                        <td className="p-3 font-mono tabular-nums">{fmtOiUsd(d.openInterestUsd)}</td>
                        <td className={`p-3 font-mono tabular-nums ${d.oiChange4hPct === null ? "text-[#8E95A2]" : d.oiChange4hPct >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"}`}>
                          {d.oiChange4hPct === null ? "—" : `${d.oiChange4hPct >= 0 ? "+" : ""}${d.oiChange4hPct.toFixed(2)}%`}
                        </td>
                        <td className="p-3 font-mono tabular-nums">{d.topLongShortRatio !== null ? d.topLongShortRatio.toFixed(2) : "—"}</td>
                        <td className="p-3 font-mono tabular-nums">{d.takerBuySellRatio !== null ? d.takerBuySellRatio.toFixed(2) : "—"}</td>
                        <td className={`p-3 font-medium ${crowd.cls}`}>{crowd.label}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* News Headlines */}
      <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12px] font-semibold flex items-center gap-1.5">
            <Newspaper className="h-3.5 w-3.5 text-[#F59E0B]" />
            Свежие крипто-новости (CoinDesk · Cointelegraph · Decrypt)
          </h3>
          <span className="text-[10px] font-mono text-[#8E95A2]">{radar.headlines.length} заголовков</span>
        </div>

        {radar.headlines.length === 0 ? (
          <p className="text-xs text-[#8E95A2] py-4 text-center">За последние 24 часа заголовков не получено.</p>
        ) : (
          <div className="space-y-2">
            {radar.headlines.slice(0, 10).map((h) => {
              const sevCls =
                h.severity === "CRITICAL"
                  ? "border-[#F43F5E]/50 text-[#F43F5E] bg-[#F43F5E]/15"
                  : h.severity === "ELEVATED"
                    ? "border-[#F59E0B]/40 text-[#F59E0B] bg-[#F59E0B]/10"
                    : "border-[#24272E] text-[#8E95A2] bg-[#0C0D0F]";
              return (
                <div key={h.id} className="rounded border border-[#24272E] bg-[#0C0D0F] p-2.5 text-xs space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    {h.link ? (
                      <a
                        href={h.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#E5E7EB] hover:text-[#F59E0B] transition-colors flex items-start gap-1 leading-snug"
                      >
                        <span>{h.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 mt-0.5 opacity-60" />
                      </a>
                    ) : (
                      <span className="text-[#E5E7EB] leading-snug">{h.title}</span>
                    )}
                    <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${sevCls}`}>
                      {h.severity}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#8E95A2] font-mono">
                    <span>{h.source}</span>
                    <span>{fmtNewsTime(h.publishedAt)}</span>
                    <span>{h.assets.join(", ")}</span>
                    <span className={h.sentiment > 0 ? "text-[#10B981]" : h.sentiment < 0 ? "text-[#F43F5E]" : "text-[#8E95A2]"}>
                      sent {h.sentiment >= 0 ? "+" : ""}{h.sentiment.toFixed(2)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
