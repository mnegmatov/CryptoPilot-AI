"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { PAPER_BREAKOUT } from "@/core/breakout-paper/strategy";
import { BreakoutSnapshot } from "@/core/breakout-paper/types";

interface BreakoutEquityChartProps {
  snapshots: BreakoutSnapshot[];
  initialBalance?: number;
  currentEquity?: number;
  recordedAt?: number;
}

export const BreakoutEquityChart: React.FC<BreakoutEquityChartProps> = ({
  snapshots,
  initialBalance = 10000,
  currentEquity,
  recordedAt,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>({
    width: 320,
    height: 230,
  });
  const [hoveredPoint, setHoveredPoint] = useState<{
    x: number;
    y: number;
    equity: number;
    timestamp: number;
  } | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0) {
          setDimensions({
            width: Math.floor(width),
            height: height > 0 ? Math.floor(height) : 230,
          });
        }
      }
    });

    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const chartData = useMemo(() => {
    const dataPoints: { timestamp: number; equity: number }[] = [];

    if (snapshots.length) {
      for (const {timestamp,equity} of snapshots) dataPoints.push({timestamp,equity});
    }
    dataPoints.sort((a,b)=>a.timestamp-b.timestamp);
    if (currentEquity !== undefined && recordedAt && recordedAt > (dataPoints.at(-1)?.timestamp ?? 0)
      && dataPoints.at(-1)?.equity !== currentEquity) {
      dataPoints.push({timestamp:recordedAt, equity:currentEquity});
    }

    let minVal = Math.min(initialBalance, ...dataPoints.map((d) => d.equity));
    let maxVal = Math.max(initialBalance, ...dataPoints.map((d) => d.equity));

    if (minVal === maxVal) {
      minVal -= 10;
      maxVal += 10;
    } else {
      const range = maxVal - minVal;
      minVal -= range * 0.12;
      maxVal += range * 0.12;
    }

    return { dataPoints, minVal, maxVal };
  }, [snapshots, initialBalance, currentEquity, recordedAt]);

  const { dataPoints, minVal, maxVal } = chartData;

  const padLeft = 58;
  const padRight = 16;
  const padTop = 20;
  const padBottom = 26;

  const width = Math.max(dimensions.width, 240);
  const height = Math.max(dimensions.height, 220);

  const innerWidth = width - padLeft - padRight;
  const innerHeight = height - padTop - padBottom;

  const getX = (index: number, total: number) => {
    if (total <= 1) return padLeft + innerWidth / 2;
    const start = dataPoints[0].timestamp;
    const duration = dataPoints[total-1].timestamp - start;
    return padLeft + (duration ? (dataPoints[index].timestamp-start)/duration : index/(total-1)) * innerWidth;
  };

  const getY = (val: number) => {
    const ratio = (val - minVal) / (maxVal - minVal);
    return padTop + innerHeight - ratio * innerHeight;
  };

  const linePoints = dataPoints.map((d, i) => ({
    x: getX(i, dataPoints.length),
    y: getY(d.equity),
    equity: d.equity,
    timestamp: d.timestamp,
  }));

  const pathD = linePoints.reduce(
    (acc, pt, i) => (i === 0 ? `M ${pt.x} ${pt.y}` : `${acc} L ${pt.x} ${pt.y}`),
    ""
  );

  const areaD =
    linePoints.length > 0
      ? `${pathD} L ${linePoints[linePoints.length - 1].x} ${padTop + innerHeight} L ${linePoints[0].x} ${padTop + innerHeight} Z`
      : "";

  const baselineY = getY(initialBalance);
  const latestEquity = dataPoints[dataPoints.length - 1]?.equity ?? initialBalance;
  const isProfitable = latestEquity >= initialBalance;
  const strokeColor = isProfitable ? "#10B981" : "#F43F5E";
  const fillColor = isProfitable ? "url(#equityGreenGradient)" : "url(#equityRedGradient)";

  return (
    <div className="w-full max-w-full bg-[#131518] border border-[#24272E] rounded-lg p-4 space-y-3 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          {isProfitable ? (
            <TrendingUp className="h-4 w-4 text-[#10B981] shrink-0" />
          ) : (
            <TrendingDown className="h-4 w-4 text-[#F43F5E] shrink-0" />
          )}
          <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
            Кривая капитала
          </h2>
          <span className="text-[11px] font-mono tabular-nums text-[#5F6673]">
            {dataPoints.length} точек
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-[#8E95A2]">Эквити</span>
          <span
            className={`font-mono tabular-nums font-semibold text-sm ${
              isProfitable ? "text-[#10B981]" : "text-[#F43F5E]"
            }`}
          >
            $
            {latestEquity.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </span>
        </div>
      </div>

      {dataPoints.length > 1 && <p className="text-[11px] text-[#AEB6C3]">
        {new Date(dataPoints[0].timestamp).toLocaleString("ru-RU")} — {new Date(dataPoints.at(-1)!.timestamp).toLocaleString("ru-RU")}
      </p>}
      {/* SVG Canvas */}
      <div
        ref={containerRef}
        className="w-full h-[220px] sm:h-[260px] relative select-none overflow-hidden touch-pan-y bg-[#0C0D0F] border border-[#24272E]/80 rounded-md"
      >
        {!dataPoints.length && <p className="absolute inset-0 grid place-items-center text-xs text-[#AEB6C3]">Нет снимков капитала</p>}
        <svg
          width={width}
          height={height}
          className="w-full h-full overflow-visible"
          onMouseLeave={() => setHoveredPoint(null)}
          onTouchEnd={() => setHoveredPoint(null)}
        >
          <defs>
            <linearGradient id="equityGreenGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10B981" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="equityRedGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F43F5E" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#F43F5E" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <line
            x1={padLeft}
            y1={padTop}
            x2={width - padRight}
            y2={padTop}
            stroke="#24272E"
            strokeDasharray="3 3"
          />
          <text
            x={padLeft - 8}
            y={padTop + 4}
            textAnchor="end"
            fontSize="10"
            fontFamily="var(--font-jetbrains-mono), monospace"
            fill="#8E95A2"
          >
            ${maxVal.toFixed(0)}
          </text>

          {/* Amber baseline $10k */}
          <line
            x1={padLeft}
            y1={baselineY}
            x2={width - padRight}
            y2={baselineY}
            stroke="#F59E0B"
            strokeDasharray="4 4"
            strokeWidth="1"
            opacity="0.65"
          />
          <text
            x={padLeft - 8}
            y={baselineY + 3}
            textAnchor="end"
            fontSize="10"
            fontFamily="var(--font-jetbrains-mono), monospace"
            fill="#F59E0B"
          >
            ${initialBalance.toFixed(0)}
          </text>

          <line
            x1={padLeft}
            y1={padTop + innerHeight}
            x2={width - padRight}
            y2={padTop + innerHeight}
            stroke="#24272E"
            strokeDasharray="3 3"
          />
          <text
            x={padLeft - 8}
            y={padTop + innerHeight + 4}
            textAnchor="end"
            fontSize="10"
            fontFamily="var(--font-jetbrains-mono), monospace"
            fill="#8E95A2"
          >
            ${minVal.toFixed(0)}
          </text>

          {areaD && <path d={areaD} fill={fillColor} />}

          {pathD && (
            <path
              d={pathD}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {linePoints.map((pt, idx) => (
            <circle
              key={idx}
              cx={pt.x}
              cy={pt.y}
              r={idx === linePoints.length - 1 ? "4" : "2.5"}
              fill={strokeColor}
              stroke="#0C0D0F"
              strokeWidth="1.5"
              className="cursor-pointer"
              onMouseEnter={() => setHoveredPoint(pt)}
              onTouchStart={() => setHoveredPoint(pt)}
            />
          ))}

          {hoveredPoint && (
            <line
              x1={hoveredPoint.x}
              y1={padTop}
              x2={hoveredPoint.x}
              y2={padTop + innerHeight}
              stroke="#F3F4F6"
              strokeWidth="1"
              strokeDasharray="2 2"
              opacity="0.35"
            />
          )}
        </svg>

        {hoveredPoint && (
          <div
            className="absolute z-20 pointer-events-none bg-[#131518] border border-[#24272E] px-2.5 py-1.5 rounded-md shadow-xl text-[11px]"
            style={{
              left: Math.min(Math.max(hoveredPoint.x - 60, 10), width - 130),
              top: Math.max(hoveredPoint.y - 48, 10),
            }}
          >
            <div className="font-mono tabular-nums font-semibold text-[#F59E0B]">
              $
              {hoveredPoint.equity.toLocaleString(undefined, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </div>
            <div className="font-mono tabular-nums text-[10px] text-[#8E95A2]">
              {new Date(hoveredPoint.timestamp).toLocaleString("ru-RU", {
                day: "2-digit", month:"2-digit",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap gap-1 items-center justify-between text-[11px] text-[#8E95A2]">
        <span>
          Старт{" "}
          <span className="font-mono tabular-nums text-[#F3F4F6]">${initialBalance.toLocaleString()}</span>
        </span>
        <span>
          Базовый риск{" "}
          <span className="font-mono tabular-nums text-[#F3F4F6]">{PAPER_BREAKOUT.riskPerTradePercent.toLocaleString("ru-RU")}%</span> на сделку
        </span>
      </div>
    </div>
  );
};
