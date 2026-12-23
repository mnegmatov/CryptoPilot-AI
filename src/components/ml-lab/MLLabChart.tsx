"use client";

import React, { useEffect, useRef, useState } from "react";

export interface PredictionPoint {
  open_time: number;
  timestamp_utc: string;
  target_timestamp_utc: string;
  prev_close: number;
  actual_close: number;
  pred_naive_persistence: number;
  pred_linear_regression: number;
  pred_random_forest: number;
  pred_lstm: number;
}

export type MLModelKey =
  | "Naive Persistence"
  | "Linear Regression"
  | "Random Forest"
  | "LSTM";

interface MLLabChartProps {
  points: PredictionPoint[];
  selectedModel: MLModelKey;
  symbol: string;
}

const MODEL_FIELD_MAP: Record<MLModelKey, keyof PredictionPoint> = {
  "Naive Persistence": "pred_naive_persistence",
  "Linear Regression": "pred_linear_regression",
  "Random Forest": "pred_random_forest",
  LSTM: "pred_lstm",
};

const MODEL_COLOR_MAP: Record<MLModelKey, string> = {
  "Naive Persistence": "#8E95A2",
  "Linear Regression": "#E5E7EB",
  "Random Forest": "#10B981",
  LSTM: "#F59E0B",
};

export const MLLabChart: React.FC<MLLabChartProps> = ({
  points,
  selectedModel,
  symbol,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      if (el.clientWidth > 0) setWidth(el.clientWidth);
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const visible = points.slice(-144);
  if (visible.length < 2) {
    return (
      <div className="h-[260px] flex items-center justify-center text-xs text-[#8E95A2]">
        Недостаточно данных для построения графика
      </div>
    );
  }

  const height = 260;
  const pad = { top: 18, right: 64, bottom: 28, left: 16 };
  const plotW = Math.max(width - pad.left - pad.right, 120);
  const plotH = height - pad.top - pad.bottom;

  const predField = MODEL_FIELD_MAP[selectedModel];
  const allVals = visible.flatMap((p) => [p.actual_close, Number(p[predField])]);
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const span = Math.max(maxVal - minVal, 1e-6);
  const yMin = minVal - span * 0.06;
  const yMax = maxVal + span * 0.06;

  const toX = (idx: number) => pad.left + (idx / (visible.length - 1)) * plotW;
  const toY = (val: number) => pad.top + (1 - (val - yMin) / (yMax - yMin)) * plotH;

  const actualPath = visible
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.actual_close).toFixed(1)}`
    )
    .join(" ");
  const predPath = visible
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(Number(p[predField])).toFixed(1)}`
    )
    .join(" ");

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => yMin + t * (yMax - yMin));
  const activePoint = (hoverIdx !== null ? visible[hoverIdx] : null) ?? visible[visible.length - 1];
  const activePred = Number(activePoint[predField]);
  const activeErr = activePred - activePoint.actual_close;

  return (
    <div ref={containerRef} className="w-full relative select-none">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 text-[#F3F4F6]">
            <span className="inline-block w-3 h-0.5 bg-[#F3F4F6]" />
            <span>Факт ({symbol})</span>
          </span>
          <span
            className="flex items-center gap-1.5"
            style={{ color: MODEL_COLOR_MAP[selectedModel] }}
          >
            <span
              className="inline-block w-3 h-0.5"
              style={{ backgroundColor: MODEL_COLOR_MAP[selectedModel] }}
            />
            <span>Прогноз ({selectedModel})</span>
          </span>
        </div>
        <div className="text-[#8E95A2] font-mono tabular-nums text-[11px] flex flex-wrap items-center gap-3">
          <span>{activePoint.target_timestamp_utc.replace("T", " ").replace("Z", " UTC")}</span>
          <span className="text-[#F3F4F6]">
            ${activePoint.actual_close.toLocaleString()}
          </span>
          <span style={{ color: MODEL_COLOR_MAP[selectedModel] }}>
            ${activePred.toLocaleString()}
          </span>
          <span className={activeErr >= 0 ? "text-[#10B981]" : "text-[#F43F5E]"}>
            Δ {activeErr >= 0 ? "+" : ""}
            {activeErr.toFixed(2)}
          </span>
        </div>
      </div>

      <svg
        width={width}
        height={height}
        className="w-full h-[260px] bg-[#0C0D0F] rounded-md border border-[#24272E]"
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = e.clientX - rect.left - pad.left;
          const idx = Math.round((relX / plotW) * (visible.length - 1));
          if (idx >= 0 && idx < visible.length) setHoverIdx(idx);
        }}
        onPointerLeave={() => setHoverIdx(null)}
      >
        {yTicks.map((tick, idx) => {
          const y = toY(tick);
          return (
            <g key={idx}>
              <line
                x1={pad.left}
                y1={y}
                x2={width - pad.right}
                y2={y}
                stroke="#181B20"
                strokeWidth="1"
              />
              <text
                x={width - pad.right + 6}
                y={y + 3}
                fill="#8E95A2"
                fontSize="10"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                ${tick >= 1000 ? tick.toFixed(0) : tick.toFixed(1)}
              </text>
            </g>
          );
        })}

        <path d={actualPath} fill="none" stroke="#F3F4F6" strokeWidth="1.6" />
        <path
          d={predPath}
          fill="none"
          stroke={MODEL_COLOR_MAP[selectedModel]}
          strokeWidth="1.8"
          strokeDasharray={selectedModel === "Naive Persistence" ? "4 3" : undefined}
        />

        {hoverIdx !== null && (
          <line
            x1={toX(hoverIdx)}
            y1={pad.top}
            x2={toX(hoverIdx)}
            y2={height - pad.bottom}
            stroke="#323640"
            strokeDasharray="3 3"
          />
        )}

        <text
          x={pad.left}
          y={height - 8}
          fill="#5F6673"
          fontSize="10"
          fontFamily="var(--font-jetbrains-mono), monospace"
        >
          {visible[0].target_timestamp_utc.slice(width < 320 ? 5 : 0, 16).replace("T", " ")}
        </text>
        <text
          x={width - pad.right} textAnchor="end"
          y={height - 8}
          fill="#5F6673"
          fontSize="10"
          fontFamily="var(--font-jetbrains-mono), monospace"
        >
          {visible[visible.length - 1].target_timestamp_utc.slice(width < 320 ? 5 : 0, 16).replace("T", " ")}
        </text>
      </svg>
    </div>
  );
};
