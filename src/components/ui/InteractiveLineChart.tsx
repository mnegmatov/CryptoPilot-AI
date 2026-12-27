"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

export interface ChartSeries {
  id: string;
  name: string;
  color: string;
  dashed?: boolean;
  strokeWidth?: number;
  points: Array<{ t: number; v: number }>;
}

interface InteractiveLineChartProps {
  series: ChartSeries[];
  height?: number;
  baseline?: number;
  baselineLabel?: string;
  formatValue?: (v: number) => string;
  formatDate?: (ts: number) => string;
  ariaLabel: string;
  emptyText?: string;
  showArea?: boolean;
}

const defaultFmtValue = (v: number) =>
  v.toLocaleString("ru-RU", { maximumFractionDigits: 2 });

const defaultFmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });

const defaultTooltipDate = (ts: number) =>
  new Date(ts).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

export const InteractiveLineChart: React.FC<InteractiveLineChartProps> = ({
  series,
  height = 220,
  baseline,
  baselineLabel,
  formatValue = defaultFmtValue,
  formatDate = defaultFmtDate,
  ariaLabel,
  emptyText = "Недостаточно данных для построения графика.",
  showArea = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setWidth(el.clientWidth || 600);
    const observer = new ResizeObserver((entries) => {
      if (entries[0] && entries[0].contentRect.width > 0) {
        setWidth(entries[0].contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const validSeries = useMemo(
    () =>
      series
        .map((s) => ({
          ...s,
          points: s.points
            .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
            .sort((a, b) => a.t - b.t),
        }))
        .filter((s) => s.points.length >= 2),
    [series]
  );

  const bounds = useMemo(() => {
    if (validSeries.length === 0) return null;
    const allT = validSeries.flatMap((s) => s.points.map((p) => p.t));
    const allV = validSeries.flatMap((s) => s.points.map((p) => p.v));
    if (typeof baseline === "number" && Number.isFinite(baseline)) {
      allV.push(baseline);
    }
    const minT = Math.min(...allT);
    const maxT = Math.max(...allT);
    const minV = Math.min(...allV);
    const maxV = Math.max(...allV);
    const spanV = Math.max(maxV - minV, Math.abs(maxV) * 0.01, 0.4);
    const pad = spanV * 0.12;
    return {
      minT,
      maxT,
      minV,
      maxV,
      lo: minV - pad,
      hi: maxV + pad,
    };
  }, [validSeries, baseline]);

  const w = Math.max(width, 280);
  const padL = width < 420 ? 52 : 62;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const plotW = Math.max(w - padL - padR, 40);
  const plotH = Math.max(height - padT - padB, 40);

  const sx = (t: number) => {
    if (!bounds || bounds.maxT <= bounds.minT) return padL;
    return padL + ((t - bounds.minT) / (bounds.maxT - bounds.minT)) * plotW;
  };

  const sy = (v: number) => {
    if (!bounds) return padT;
    return padT + (1 - (v - bounds.lo) / Math.max(bounds.hi - bounds.lo, 1e-6)) * plotH;
  };

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!bounds) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const clampedX = Math.max(padL, Math.min(w - padR, x));
    const ratio = (clampedX - padL) / plotW;
    const t = bounds.minT + ratio * (bounds.maxT - bounds.minT);
    setHoverT(t);
    setHoverX(clampedX);
  };

  const hoveredValues = useMemo(() => {
    if (hoverT === null || validSeries.length === 0) return [];
    return validSeries.map((s) => {
      let closest = s.points[0];
      let bestDist = Math.abs(closest.t - hoverT);
      for (let i = 1; i < s.points.length; i++) {
        const d = Math.abs(s.points[i].t - hoverT);
        if (d < bestDist) {
          closest = s.points[i];
          bestDist = d;
        }
      }
      return {
        id: s.id,
        name: s.name,
        color: s.color,
        point: closest,
      };
    });
  }, [hoverT, validSeries]);

  if (!bounds || bounds.maxT <= bounds.minT) {
    return (
      <div
        ref={containerRef}
        style={{ height }}
        className="w-full flex items-center justify-center text-xs text-[#8E95A2] border border-dashed border-[#24272E] rounded-md px-4 text-center"
      >
        {emptyText}
      </div>
    );
  }

  const gradId = `ilc-grad-${validSeries[0].id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const midV = (bounds.lo + bounds.hi) / 2;
  const activeTimestamp = hoveredValues[0]?.point.t ?? hoverT;
  const tooltipLeft = hoverX > w * 0.56 ? undefined : Math.min(hoverX + 10, w - 180);
  const tooltipRight = hoverX > w * 0.56 ? Math.min(w - hoverX + 10, w - 180) : undefined;

  return (
    <div ref={containerRef} className="relative w-full overflow-hidden select-none" style={{ height }}>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${w} ${height}`}
        role="img"
        aria-label={ariaLabel}
        className="block touch-pan-y cursor-crosshair"
        onPointerMove={handlePointer}
        onPointerDown={handlePointer}
        onPointerLeave={() => setHoverT(null)}
        onPointerCancel={() => setHoverT(null)}
      >
        {showArea && validSeries.length === 1 && (
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={validSeries[0].color} stopOpacity="0.22" />
              <stop offset="100%" stopColor={validSeries[0].color} stopOpacity="0" />
            </linearGradient>
          </defs>
        )}

        {/* Grid lines */}
        <line x1={padL} y1={padT} x2={w - padR} y2={padT} stroke="#1F232A" strokeDasharray="3 3" />
        <line x1={padL} y1={sy(midV)} x2={w - padR} y2={sy(midV)} stroke="#1F232A" strokeDasharray="3 3" />
        <line x1={padL} y1={padT + plotH} x2={w - padR} y2={padT + plotH} stroke="#1F232A" strokeDasharray="3 3" />

        {/* Optional baseline */}
        {typeof baseline === "number" && Number.isFinite(baseline) && (
          <>
            <line
              x1={padL}
              y1={sy(baseline)}
              x2={w - padR}
              y2={sy(baseline)}
              stroke="#525865"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
            {baselineLabel && (
              <text
                x={w - padR}
                y={Math.max(padT + 10, sy(baseline) - 4)}
                textAnchor="end"
                fill="#7C8494"
                fontSize="10"
                fontFamily="monospace"
              >
                {baselineLabel}
              </text>
            )}
          </>
        )}

        {/* Single-series optional area fill */}
        {showArea && validSeries.length === 1 && (() => {
          const pts = validSeries[0].points;
          const line = pts
            .map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.t).toFixed(1)},${sy(p.v).toFixed(1)}`)
            .join(" ");
          const area = `${line} L${sx(pts[pts.length - 1].t).toFixed(1)},${(padT + plotH).toFixed(1)} L${sx(pts[0].t).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
          return <path d={area} fill={`url(#${gradId})`} />;
        })()}

        {/* Series lines */}
        {validSeries.map((s) => (
          <path
            key={s.id}
            d={s.points
              .map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.t).toFixed(1)},${sy(p.v).toFixed(1)}`)
              .join(" ")}
            fill="none"
            stroke={s.color}
            strokeWidth={s.strokeWidth ?? 2}
            strokeDasharray={s.dashed ? "5 4" : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {/* Hover crosshair & dots */}
        {hoverT !== null && (
          <g pointerEvents="none">
            <line
              x1={hoverX}
              y1={padT}
              x2={hoverX}
              y2={padT + plotH}
              stroke="#525865"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            {hoveredValues.map((hv) => (
              <circle
                key={hv.id}
                cx={sx(hv.point.t)}
                cy={sy(hv.point.v)}
                r="3.5"
                fill={hv.color}
                stroke="#0C0D0F"
                strokeWidth="1.5"
              />
            ))}
          </g>
        )}

        {/* Y axis labels */}
        <text x={padL - 6} y={padT + 4} textAnchor="end" fill="#8E95A2" fontSize="10" fontFamily="monospace">
          {formatValue(bounds.hi)}
        </text>
        <text x={padL - 6} y={sy(midV) + 3} textAnchor="end" fill="#7C8494" fontSize="10" fontFamily="monospace">
          {formatValue(midV)}
        </text>
        <text x={padL - 6} y={padT + plotH + 3} textAnchor="end" fill="#8E95A2" fontSize="10" fontFamily="monospace">
          {formatValue(bounds.lo)}
        </text>

        {/* X axis labels */}
        <text x={padL} y={height - 6} textAnchor="start" fill="#8E95A2" fontSize="10" fontFamily="monospace">
          {formatDate(bounds.minT)}
        </text>
        <text x={w - padR} y={height - 6} textAnchor="end" fill="#8E95A2" fontSize="10" fontFamily="monospace">
          {formatDate(bounds.maxT)}
        </text>
      </svg>

      {/* Interactive Tooltip */}
      {hoverT !== null && hoveredValues.length > 0 && (
        <div
          className="absolute top-2 z-20 pointer-events-none rounded-md border border-[#323640] bg-[#131518]/95 backdrop-blur-sm px-2.5 py-2 text-[11px] shadow-xl max-w-[200px]"
          style={{ left: tooltipLeft, right: tooltipRight }}
        >
          {activeTimestamp !== null && (
            <div className="text-[10px] font-mono text-[#8E95A2] mb-1">
              {defaultTooltipDate(activeTimestamp)}
            </div>
          )}
          <div className="space-y-1">
            {hoveredValues.map((hv) => (
              <div key={hv.id} className="flex items-center justify-between gap-2.5">
                <span className="flex items-center gap-1.5 text-[#CBD5E1] truncate">
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: hv.color }}
                  />
                  <span className="truncate">{hv.name}</span>
                </span>
                <span className="font-mono tabular-nums text-[#F3F4F6] font-medium shrink-0">
                  {formatValue(hv.point.v)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
