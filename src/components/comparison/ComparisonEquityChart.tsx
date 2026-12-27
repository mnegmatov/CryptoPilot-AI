"use client";

import React, { useMemo, useState } from "react";
import { InteractiveLineChart, ChartSeries } from "@/components/ui/InteractiveLineChart";
import type { BotComparisonRow, ComparisonPeriodKey } from "@/app/api/comparison/route";

const BOT_COLORS: Record<string, string> = {
  "ai-pilot": "#F59E0B",
  "model-d-long": "#10B981",
  "cross20-long": "#38BDF8",
  "breakout-long": "#94A3B8",
  "model-d-short": "#F43F5E",
  "cross20-short": "#FB923C",
  "breakout-short": "#CBD5E1",
};

const WINDOW_MS: Record<Exclude<ComparisonPeriodKey, "all">, number> = {
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
  "90d": 90 * 86_400_000,
  "1y": 365 * 86_400_000,
};

export function ComparisonEquityChart({
  bots,
  period,
}: {
  bots: BotComparisonRow[];
  period: ComparisonPeriodKey;
}) {
  const [hidden, setHidden] = useState<Record<string, boolean>>({});

  const toggle = (id: string) => {
    setHidden((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const chartSeries = useMemo<ChartSeries[]>(() => {
    const now = Date.now();
    const cutoff = period === "all" ? 0 : now - WINDOW_MS[period];

    return bots
      .filter((bot) => !hidden[bot.id])
      .map((bot) => {
        const pts = (bot.equityCurve ?? [])
          .filter((p) => p.t >= cutoff && Number.isFinite(p.eq))
          .map((p) => ({
            t: p.t,
            v: ((p.eq - bot.initialBalance) / Math.max(bot.initialBalance, 1)) * 100,
          }));
        return {
          id: bot.id,
          name: bot.name,
          color: BOT_COLORS[bot.id] ?? "#8E95A2",
          points: pts,
          strokeWidth: bot.id === "ai-pilot" ? 2.4 : 1.8,
        };
      })
      .filter((s) => s.points.length >= 2);
  }, [bots, period, hidden]);

  return (
    <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
          Кривые доходности (% от стартовых 10 000 USDT)
        </h2>
        <span className="text-[11px] text-[#8E95A2]">
          Наведите для значений · нажмите на бота в легенде
        </span>
      </div>

      {/* Clickable legend */}
      <div className="flex flex-wrap gap-1.5">
        {bots.map((bot) => {
          const color = BOT_COLORS[bot.id] ?? "#8E95A2";
          const isHidden = Boolean(hidden[bot.id]);
          const hasPts = (bot.equityCurve?.length ?? 0) >= 2;
          return (
            <button
              key={bot.id}
              type="button"
              aria-pressed={!isHidden && hasPts}
              onClick={() => toggle(bot.id)}
              className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 rounded border text-[11px] flex items-center gap-1.5 transition-opacity active:scale-95 ${
                isHidden || !hasPts
                  ? "border-[#24272E] bg-[#0C0D0F] text-[#7C8494] opacity-60"
                  : "border-[#323640] bg-[#1A1D22] text-[#F3F4F6]"
              }`}
            >
              <span
                className="inline-block w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: color }}
              />
              <span>{bot.name}</span>
            </button>
          );
        })}
      </div>

      <InteractiveLineChart
        series={chartSeries}
        height={220}
        baseline={0}
        baselineLabel="0%"
        formatValue={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`}
        ariaLabel="Кривые доходности всех 7 ботов"
        emptyText="Недостаточно исторических точек за выбранный период (появятся автоматически с накоплением снимков)."
      />
    </div>
  );
}
