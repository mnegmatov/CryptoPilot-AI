"use client";

import React, { useMemo, useState } from "react";
import type { BotComparisonRow, ComparisonPeriodKey } from "@/app/api/comparison/route";

const BOT_COLORS: Record<string, string> = {
  "ai-pilot": "#F59E0B",
  "model-d-long": "#10B981",
  "cross20-long": "#38BDF8",
  "breakout-long": "#A78BFA",
  "model-d-short": "#F43F5E",
  "cross20-short": "#FB923C",
  "breakout-short": "#E879F9",
};

const WINDOW_MS: Record<Exclude<ComparisonPeriodKey, "all">, number> = {
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
  "90d": 90 * 86_400_000,
  "1y": 365 * 86_400_000,
};

interface NormalizedPoint {
  t: number;
  retPct: number;
}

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

  const chartData = useMemo(() => {
    const now = Date.now();
    const cutoff = period === "all" ? 0 : now - WINDOW_MS[period];

    const series = bots
      .map((bot) => {
        const pts = (bot.equityCurve ?? [])
          .filter((p) => p.t >= cutoff && Number.isFinite(p.eq))
          .map((p) => ({
            t: p.t,
            retPct: ((p.eq - bot.initialBalance) / Math.max(bot.initialBalance, 1)) * 100,
          }));
        return {
          id: bot.id,
          name: bot.name,
          color: BOT_COLORS[bot.id] ?? "#94A3B8",
          points: pts,
          visible: !hidden[bot.id],
        };
      })
      .filter((s) => s.points.length >= 2);

    const visibleSeries = series.filter((s) => s.visible);
    if (visibleSeries.length === 0) {
      return { series, visibleSeries, hasChart: false, minT: 0, maxT: 1, lo: -1, hi: 1 };
    }

    const allT = visibleSeries.flatMap((s) => s.points.map((p) => p.t));
    const allR = visibleSeries.flatMap((s) => s.points.map((p) => p.retPct));
    const minT = Math.min(...allT);
    const maxT = Math.max(...allT);
    const minR = Math.min(...allR, 0);
    const maxR = Math.max(...allR, 0);
    const spanR = Math.max(maxR - minR, 0.4);
    const pad = spanR * 0.12;

    return {
      series,
      visibleSeries,
      hasChart: maxT > minT,
      minT,
      maxT,
      lo: minR - pad,
      hi: maxR + pad,
    };
  }, [bots, period, hidden]);

  const w = 680;
  const h = 210;
  const padL = 52;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const sx = (t: number) =>
    chartData.maxT <= chartData.minT
      ? padL
      : padL + ((t - chartData.minT) / (chartData.maxT - chartData.minT)) * plotW;

  const sy = (r: number) =>
    padT + (1 - (r - chartData.lo) / Math.max(chartData.hi - chartData.lo, 1e-6)) * plotH;

  const pathOf = (pts: NormalizedPoint[]) =>
    pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.t).toFixed(1)},${sy(p.retPct).toFixed(1)}`)
      .join(" ");

  const fmtAxisDate = (ts: number) =>
    new Date(ts).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });

  return (
    <div className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold">Кривые доходности (% от стартовых 10 000 USDT)</h2>
        <span className="text-[11px] text-[#8E95A2]">Нажмите на легенду, чтобы скрыть/показать бота</span>
      </div>

      {/* Clickable legend */}
      <div className="flex flex-wrap gap-1.5">
        {bots.map((bot) => {
          const color = BOT_COLORS[bot.id] ?? "#94A3B8";
          const isHidden = Boolean(hidden[bot.id]);
          const hasPts = (bot.equityCurve?.length ?? 0) >= 2;
          return (
            <button
              key={bot.id}
              type="button"
              onClick={() => toggle(bot.id)}
              className={`px-2 py-1 rounded border text-[11px] flex items-center gap-1.5 transition-opacity ${
                isHidden || !hasPts
                  ? "border-[#24272E] bg-[#0C0D0F] text-[#6B7280] opacity-60"
                  : "border-[#323640] bg-[#1A1D22] text-[#E5E7EB]"
              }`}
            >
              <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
              <span>{bot.name}</span>
            </button>
          );
        })}
      </div>

      {!chartData.hasChart ? (
        <div className="h-[160px] flex items-center justify-center text-xs text-[#8E95A2] border border-dashed border-[#24272E] rounded">
          Недостаточно исторических точек за выбранный период (появятся автоматически с накоплением снимков).
        </div>
      ) : (
        <div className="w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="w-full h-auto"
            role="img"
            aria-label="Кривые доходности всех 7 ботов"
          >
            {/* Grid lines */}
            <line x1={padL} y1={padT} x2={w - padR} y2={padT} stroke="#24272E" strokeDasharray="3 3" />
            <line x1={padL} y1={sy(0)} x2={w - padR} y2={sy(0)} stroke="#4B5563" strokeDasharray="4 4" strokeWidth="1" />
            <line x1={padL} y1={h - padB} x2={w - padR} y2={h - padB} stroke="#24272E" strokeDasharray="3 3" />

            {/* Series paths */}
            {chartData.visibleSeries.map((s) => (
              <path
                key={s.id}
                d={pathOf(s.points)}
                fill="none"
                stroke={s.color}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}

            {/* Y labels */}
            <text x={padL - 6} y={padT + 4} textAnchor="end" fill="#8E95A2" fontSize="10" fontFamily="monospace">
              {chartData.hi >= 0 ? "+" : ""}
              {chartData.hi.toFixed(2)}%
            </text>
            <text x={padL - 6} y={sy(0) + 3} textAnchor="end" fill="#9CA3AF" fontSize="10" fontFamily="monospace">
              0.00%
            </text>
            <text x={padL - 6} y={h - padB + 3} textAnchor="end" fill="#8E95A2" fontSize="10" fontFamily="monospace">
              {chartData.lo >= 0 ? "+" : ""}
              {chartData.lo.toFixed(2)}%
            </text>

            {/* X labels */}
            <text x={padL} y={h - 6} textAnchor="start" fill="#8E95A2" fontSize="10" fontFamily="monospace">
              {fmtAxisDate(chartData.minT)}
            </text>
            <text x={w - padR} y={h - 6} textAnchor="end" fill="#8E95A2" fontSize="10" fontFamily="monospace">
              {fmtAxisDate(chartData.maxT)}
            </text>
          </svg>
        </div>
      )}
    </div>
  );
}
