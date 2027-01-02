"use client";

import React from "react";
import { InteractiveLineChart } from "@/components/ui/InteractiveLineChart";
import type { AiPilotClosedTrade, AiPilotSnapshot } from "@/core/ai-pilot/types";

interface CurvePoint {
  t: number;
  eq: number;
}

function fmtUsdShort(v: number): string {
  return `$${v.toLocaleString("ru-RU", { maximumFractionDigits: 0 })}`;
}

function BarList({
  items,
  emptyText,
}: {
  items: Array<{ label: string; value: number; suffix?: string }>;
  emptyText: string;
}) {
  if (!items.length) {
    return (
      <div className="h-[110px] flex items-center justify-center text-xs text-[#8E95A2] border border-dashed border-[#24272E] rounded">
        {emptyText}
      </div>
    );
  }
  const maxAbs = Math.max(...items.map((x) => Math.abs(x.value)), 1);
  return (
    <div className="space-y-2">
      {items.map((it) => {
        const pct = Math.min(100, (Math.abs(it.value) / maxAbs) * 100);
        const pos = it.value >= 0;
        return (
          <div key={it.label} className="space-y-1 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-[#CBD5E1] truncate">{it.label}</span>
              <span className={`font-mono tabular-nums ${pos ? "text-[#10B981]" : "text-[#F43F5E]"}`}>
                {pos ? "+" : ""}
                {it.value.toFixed(2)}
                {it.suffix ?? " USDT"}
              </span>
            </div>
            <div className="h-1.5 w-full bg-[#1A1D22] rounded overflow-hidden">
              <div
                className={`h-full ${pos ? "bg-[#10B981]" : "bg-[#F43F5E]"}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AiPilotCharts({
  snapshots,
  trades,
  baseCurve,
  aiCurve,
  calibrationCurve,
}: {
  snapshots: AiPilotSnapshot[];
  trades: AiPilotClosedTrade[];
  baseCurve: CurvePoint[];
  aiCurve: CurvePoint[];
  calibrationCurve: Array<{ predicted: number; observed: number }>;
}) {
  const liveEqPoints = snapshots.map((s) => ({ t: s.timestamp, v: s.equity }));
  const ddPoints = snapshots.map((s) => ({ t: s.timestamp, v: -Math.abs(s.drawdownPct) }));

  const byDay = new Map<string, number>();
  const byMonth = new Map<string, number>();
  const byAsset = new Map<string, number>();
  const byStrat = new Map<string, number>();
  let longPnl = 0;
  let shortPnl = 0;
  const wins: number[] = [];
  const losses: number[] = [];

  for (const t of trades) {
    const d = new Date(t.exitTimestamp).toISOString().slice(0, 10);
    const m = d.slice(0, 7);
    byDay.set(d, (byDay.get(d) ?? 0) + t.netPnl);
    byMonth.set(m, (byMonth.get(m) ?? 0) + t.netPnl);
    byAsset.set(t.asset.replace("USDT", ""), (byAsset.get(t.asset.replace("USDT", "")) ?? 0) + t.netPnl);
    byStrat.set(t.strategy, (byStrat.get(t.strategy) ?? 0) + t.netPnl);
    if (t.direction === "LONG") longPnl += t.netPnl;
    else shortPnl += t.netPnl;
    if (t.netPnl > 0) wins.push(t.netPnl);
    else losses.push(t.netPnl);
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-[#F3F4F6]">Кривая капитала (live демо)</h3>
            <span className="text-[10px] font-mono text-[#10B981]">USDT</span>
          </div>
          <InteractiveLineChart
            series={[{ id: "ai-eq", name: "Autopilot", color: "#10B981", points: liveEqPoints }]}
            height={190}
            baseline={10000}
            baselineLabel="$10 000"
            formatValue={fmtUsdShort}
            showArea
            ariaLabel="Кривая капитала Autopilot"
            emptyText="Недостаточно данных для кривой капитала"
          />
        </div>

        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-[#F3F4F6]">Просадка (live демо)</h3>
            <span className="text-[10px] font-mono text-[#F43F5E]">%</span>
          </div>
          <InteractiveLineChart
            series={[{ id: "ai-dd", name: "Просадка", color: "#F43F5E", points: ddPoints }]}
            height={190}
            baseline={0}
            formatValue={(v) => `${v.toFixed(2)}%`}
            showArea
            ariaLabel="Просадка Autopilot"
            emptyText="Недостаточно данных для графика просадки"
          />
        </div>
      </div>

      {/* Historical OOS AI vs Base */}
      <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">
            Autopilot против базового алгоритма{" "}
            <span className="text-[#8E95A2] font-normal">(OOS 2024-07 → 2026-09)</span>
          </h3>
          <div className="flex items-center gap-3 text-[11px] font-mono">
            <span className="text-[#F59E0B]">— Autopilot</span>
            <span className="text-[#8E95A2]">-- Cruise без AI</span>
          </div>
        </div>
        <InteractiveLineChart
          series={[
            {
              id: "ai-oos",
              name: "Autopilot",
              color: "#F59E0B",
              points: aiCurve.map((p) => ({ t: p.t, v: p.eq })),
            },
            {
              id: "base-oos",
              name: "Cruise",
              color: "#8E95A2",
              dashed: true,
              strokeWidth: 1.6,
              points: baseCurve.map((p) => ({ t: p.t, v: p.eq })),
            },
          ]}
          height={210}
          formatValue={fmtUsdShort}
          ariaLabel="Сравнение Autopilot и базовой модели на OOS"
          emptyText="Историческая кривая OOS недоступна"
        />
        <p className="text-[11px] text-[#8E95A2]">
          Архив исходного исследования до исправления бэктеста. Кривые показывают симуляцию Model D с фильтром и без него.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2.5">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">Прибыль по дням</h3>
          <BarList
            items={[...byDay.entries()].slice(-10).map(([label, value]) => ({ label, value }))}
            emptyText="Недостаточно закрытых сделок"
          />
        </div>
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2.5">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">Прибыль по месяцам</h3>
          <BarList
            items={[...byMonth.entries()].slice(-10).map(([label, value]) => ({ label, value }))}
            emptyText="Недостаточно закрытых сделок"
          />
        </div>
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2.5">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">Доходность по монетам</h3>
          <BarList
            items={[...byAsset.entries()].map(([label, value]) => ({ label, value }))}
            emptyText="Сделок пока нет"
          />
        </div>
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2.5">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">Доходность по стратегиям</h3>
          <BarList
            items={[...byStrat.entries()].map(([label, value]) => ({ label, value }))}
            emptyText="Сделок пока нет"
          />
        </div>
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2.5">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">LONG против SHORT</h3>
          <BarList
            items={trades.length ? [{ label: "LONG", value: longPnl }, { label: "SHORT", value: shortPnl }] : []}
            emptyText="Сделок пока нет"
          />
        </div>
        <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2.5">
          <h3 className="text-[13px] font-semibold text-[#F3F4F6]">Распределение сделок</h3>
          {trades.length === 0 ? (
            <div className="h-[110px] flex items-center justify-center text-xs text-[#8E95A2] border border-dashed border-[#24272E] rounded">
              Сделок пока нет
            </div>
          ) : (
            <div className="text-xs space-y-2">
              <div className="flex justify-between">
                <span className="text-[#8E95A2]">Прибыльных</span>
                <span className="font-mono text-[#10B981]">
                  {wins.length} (ср. +{(wins.reduce((a, b) => a + b, 0) / Math.max(1, wins.length)).toFixed(2)} USDT)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E95A2]">Убыточных</span>
                <span className="font-mono text-[#F43F5E]">
                  {losses.length} (ср. {(losses.reduce((a, b) => a + b, 0) / Math.max(1, losses.length)).toFixed(2)} USDT)
                </span>
              </div>
              <div className="flex h-3 rounded overflow-hidden bg-[#1A1D22]">
                <div className="bg-[#10B981]" style={{ width: `${(wins.length / trades.length) * 100}%` }} />
                <div className="bg-[#F43F5E]" style={{ width: `${(losses.length / trades.length) * 100}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Calibration Curve (OOS) */}
      <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-2">
        <h3 className="text-[13px] font-semibold text-[#F3F4F6]">
          Калибровка прогнозов модели{" "}
          <span className="text-[#8E95A2] font-normal">(OOS: прогноз vs факт)</span>
        </h3>
        {calibrationCurve.length === 0 ? (
          <div className="h-[110px] flex items-center justify-center text-xs text-[#8E95A2] border border-dashed border-[#24272E] rounded">
            Данные калибровки недоступны
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-2 text-xs">
            {calibrationCurve.map((b, i) => (
              <div key={i} className="rounded border border-[#24272E] bg-[#0C0D0F] p-2 text-center font-mono tabular-nums">
                <div className="text-[10px] text-[#8E95A2]">Прогноз</div>
                <div className="text-[#F59E0B]">{(b.predicted * 100).toFixed(1)}%</div>
                <div className="text-[10px] text-[#8E95A2] mt-1">Факт</div>
                <div className="text-[#F3F4F6]">{(b.observed * 100).toFixed(1)}%</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
