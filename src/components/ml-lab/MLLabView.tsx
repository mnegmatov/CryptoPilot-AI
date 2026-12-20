"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Brain,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FlaskConical,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { MLLabChart, MLModelKey, PredictionPoint } from "./MLLabChart";

interface ModelMetrics {
  mae: number;
  rmse: number;
  mape_pct: number;
  directional_accuracy_pct: number | null;
  directional_calls_pct?: number;
  mean_error: number;
  std_error: number;
  training_time_sec: number;
  inference_time_sec: number;
  inference_ms_per_sample: number;
  n_samples: number;
}

interface ModelReport {
  config: Record<string, unknown>;
  hardware: string;
  history?: Array<{ epoch: number; train_loss: number; val_loss: number }>;
  top_features?: Array<{ feature: string; importance: number }>;
  val_metrics: ModelMetrics;
  test_metrics: ModelMetrics;
}

interface SymbolReport {
  symbol: string;
  interval: string;
  trained_at_utc: string;
  random_seed: number;
  dataset: {
    source: string;
    final_observations: number;
    processed_observations: number;
    start_date_utc: string;
    end_date_utc: string;
    feature_count_full: number;
    prediction_horizon: string;
  };
  split: {
    total_observations: number;
    train_size: number;
    val_size: number;
    test_size: number;
    train_range_utc: [string, string];
    val_range_utc: [string, string];
    test_range_utc: [string, string];
  };
  models: Record<MLModelKey, ModelReport>;
}

interface OptimizationExperiment {
  experiment_id: string;
  model: string;
  hyperparameters: Record<string, unknown>;
  val_mae: number;
  val_rmse: number;
  val_directional_accuracy: number | null;
  training_time_sec: number;
  status: string;
  selected: boolean;
  selection_reason: string;
}

interface LivePredictionEntry {
  predicted_close: number;
  delta_usd: number;
  delta_pct: number;
  direction: "UP" | "DOWN" | "FLAT";
}

interface LivePredictionResponse {
  success: boolean;
  symbol: string;
  source: string;
  inferenceMode: string;
  generated_at_utc: string;
  latest_closed_candle_utc: string;
  latest_close: number;
  target_candle_utc: string;
  predictions: Record<MLModelKey, LivePredictionEntry>;
}

const MODELS: MLModelKey[] = [
  "Naive Persistence",
  "Linear Regression",
  "Random Forest",
  "LSTM",
];

export const MLLabView: React.FC = () => {
  const [symbol, setSymbol] = useState<"BTCUSDT" | "ETHUSDT">("BTCUSDT");
  const [selectedModel, setSelectedModel] = useState<MLModelKey>("LSTM");
  const [optFilter, setOptFilter] = useState<string>("ALL");

  const [loadingResults, setLoadingResults] = useState(true);
  const [resultsError, setResultsError] = useState<string | null>(null);
  const [summary, setSummary] = useState<{
    environment?: Record<string, unknown>;
    symbols?: Record<string, SymbolReport>;
    disclaimer?: string;
  } | null>(null);
  const [experiments, setExperiments] = useState<OptimizationExperiment[]>([]);
  const [recentPredictions, setRecentPredictions] = useState<PredictionPoint[]>([]);
  const [availablePlots, setAvailablePlots] = useState<string[]>([]);

  const [liveForecast, setLiveForecast] = useState<LivePredictionResponse | null>(null);
  const [loadingLive, setLoadingLive] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const loadLabData = useCallback(async (sym: "BTCUSDT" | "ETHUSDT") => {
    setLoadingResults(true);
    setResultsError(null);
    try {
      const res = await fetch(`/api/ml-lab/results?symbol=${sym}`, { cache: "no-store" });
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || "Failed to load ML lab results");
      }
      setSummary(data.summary);
      setExperiments(data.experiments || []);
      setRecentPredictions(data.recentPredictions || []);
      setAvailablePlots(data.availablePlots || []);
    } catch (err: any) {
      setResultsError(err.message || "Failed to load ML research data");
    } finally {
      setLoadingResults(false);
    }
  }, []);

  const loadLiveForecast = useCallback(async (sym: "BTCUSDT" | "ETHUSDT") => {
    setLoadingLive(true);
    setLiveError(null);
    try {
      const res = await fetch(`/api/ml-lab/predict?symbol=${sym}`, { cache: "no-store" });
      const data = await res.json();
      if (data.success) {
        setLiveForecast(data);
      } else {
        setLiveError(data.error || "Failed to fetch the t+1 forecast");
      }
    } catch (err: any) {
      setLiveError(err?.message || "Failed to connect to the prediction service");
    } finally {
      setLoadingLive(false);
    }
  }, []);

  useEffect(() => {
    loadLabData(symbol);
    loadLiveForecast(symbol);
  }, [symbol, loadLabData, loadLiveForecast]);

  const symbolReport: SymbolReport | undefined = summary?.symbols?.[symbol];
  const selectedModelReport: ModelReport | undefined = symbolReport?.models?.[selectedModel];

  const bestMaeModel = useMemo(() => {
    if (!symbolReport) return null;
    return MODELS.reduce((best, m) =>
      symbolReport.models[m].test_metrics.mae < symbolReport.models[best].test_metrics.mae
        ? m
        : best
    , MODELS[0]);
  }, [symbolReport]);

  const bestDirModel = useMemo(() => {
    if (!symbolReport) return null;
    const directionalModels = MODELS.filter(
      (m) => symbolReport.models[m].test_metrics.directional_accuracy_pct !== null
    );
    if (directionalModels.length === 0) return null;
    return directionalModels.reduce((best, m) =>
      (symbolReport.models[m].test_metrics.directional_accuracy_pct ?? -Infinity) >
      (symbolReport.models[best].test_metrics.directional_accuracy_pct ?? -Infinity)
        ? m
        : best
    , directionalModels[0]);
  }, [symbolReport]);

  const filteredExperiments = useMemo(() => {
    if (optFilter === "ALL") return experiments;
    return experiments.filter((e) => e.model === optFilter);
  }, [experiments, optFilter]);

  const selectedLivePrediction = liveForecast?.predictions?.[selectedModel];
  const isSnapshotForecast = liveForecast?.inferenceMode === "saved_snapshot";
  const inferenceBadge = isSnapshotForecast
    ? "Saved Test Snapshot"
    : liveForecast?.inferenceMode === "local_python_api"
    ? "Live Python API"
    : liveForecast?.inferenceMode === "local_python_cli"
    ? "Live Python CLI"
    : "Unknown Source";

  return (
    <div className="flex-1 bg-[#080B10] overflow-y-auto w-full max-w-full min-w-0">
      <div className="max-w-7xl mx-auto p-3.5 sm:p-6 space-y-5">
        {/* Educational & Non-Trading Boundary Banner */}
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start space-x-3">
            <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-white">
                  Machine Learning Prediction Lab
                </h1>
                <span className="px-2 py-0.5 text-[10px] font-mono uppercase bg-amber-500/15 text-amber-300 border border-amber-500/30 rounded">
                  Academic Research Only
                </span>
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Research module comparing four models that forecast the next-hour (t+1) closing price:
                <strong className="text-white"> Naive Persistence</strong>,{" "}
                <strong className="text-sky-400">Linear Regression</strong>,{" "}
                <strong className="text-emerald-400">Random Forest</strong> and{" "}
                <strong className="text-amber-400">PyTorch LSTM</strong>. Forecasts are isolated from the trading strategies (Model D / V1–V3) and are not financial advice.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => loadLiveForecast(symbol)}
            disabled={loadingLive}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#141A29] hover:bg-[#1E2638] border border-[#263046] text-xs font-mono text-sky-300 flex items-center justify-center space-x-2 shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingLive ? "animate-spin" : ""}`} />
            <span>Refresh t+1 forecast</span>
          </button>
        </div>

        {/* Selectors Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-3 flex items-center justify-between">
            <span className="text-xs font-mono text-[#7B849B]">Asset (1H timeframe)</span>
            <div className="flex bg-[#141A29] p-0.5 rounded-lg border border-[#1E2638]">
              {(["BTCUSDT", "ETHUSDT"] as const).map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setSymbol(sym)}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono font-semibold transition-colors ${
                    symbol === sym
                      ? "bg-sky-500 text-white"
                      : "text-[#7B849B] hover:text-white"
                  }`}
                >
                  {sym === "BTCUSDT" ? "BTC/USDT" : "ETH/USDT"}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-mono text-[#7B849B]">Model</span>
            <div className="flex flex-wrap bg-[#141A29] p-0.5 rounded-lg border border-[#1E2638] gap-1">
              {MODELS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSelectedModel(m)}
                  className={`px-2.5 py-1.5 rounded-md text-[11px] font-mono font-medium transition-colors ${
                    selectedModel === m
                      ? "bg-indigo-500 text-white"
                      : "text-[#7B849B] hover:text-white"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loadingResults ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 h-40 animate-pulse" />
              <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 h-40 animate-pulse"
                  />
                ))}
              </div>
            </div>
            <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-8 text-center text-xs font-mono text-[#7B849B]">
              Loading ML research results and saved experiments...
            </div>
          </div>
        ) : resultsError || !symbolReport ? (
          <div className="bg-[#0E131F] border border-rose-500/40 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs font-mono text-rose-300">
              {resultsError || "No data found for the selected symbol."}
            </div>
            <button
              type="button"
              onClick={() => loadLabData(symbol)}
              className="px-3 py-1.5 rounded-lg bg-[#141A29] hover:bg-[#1E2638] border border-rose-500/30 text-xs font-mono text-white shrink-0"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {/* Live Next-Hour Forecast + 4 Test Metrics */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono text-[#7B849B] flex items-center space-x-1.5">
                    <Brain className="h-4 w-4 text-sky-400" />
                    <span>{isSnapshotForecast ? "Saved test-set forecast sample" : "Next 1H candle forecast"}</span>
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#141A29] border border-[#263046] text-[#94A3B8]">
                    {inferenceBadge}
                  </span>
                </div>

                {liveForecast && selectedLivePrediction ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="bg-[#141A29] rounded-lg p-3 border border-[#1E2638]">
                        <div className="text-[10px] font-mono text-[#7B849B]">
                          {isSnapshotForecast ? "Price at snapshot close" : "Last closed price"}
                        </div>
                        <div className="text-lg font-bold font-mono text-white mt-0.5">
                          ${liveForecast.latest_close.toLocaleString()}
                        </div>
                        <div className="text-[10px] font-mono text-[#64748B] mt-0.5">
                          {liveForecast.latest_closed_candle_utc.slice(5, 16).replace("T", " ")} UTC
                        </div>
                      </div>

                      <div className="bg-[#141A29] rounded-lg p-3 border border-sky-500/30">
                        <div className="text-[10px] font-mono text-sky-300">
                          Forecast ({selectedModel})
                        </div>
                        <div className="text-lg font-bold font-mono text-sky-400 mt-0.5">
                          ${selectedLivePrediction.predicted_close.toLocaleString()}
                        </div>
                        <div
                          className={`text-[10px] font-mono mt-0.5 flex items-center space-x-1 ${
                            selectedLivePrediction.delta_usd > 0
                              ? "text-emerald-400"
                              : selectedLivePrediction.delta_usd < 0
                              ? "text-rose-400"
                              : "text-[#94A3B8]"
                          }`}
                        >
                          {selectedLivePrediction.delta_usd >= 0 ? (
                            <TrendingUp className="h-3 w-3" />
                          ) : (
                            <TrendingDown className="h-3 w-3" />
                          )}
                          <span>
                            {selectedLivePrediction.delta_usd >= 0 ? "+" : ""}
                            {selectedLivePrediction.delta_usd.toFixed(2)} (
                            {selectedLivePrediction.delta_pct >= 0 ? "+" : ""}
                            {selectedLivePrediction.delta_pct.toFixed(3)}%)
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="text-[10px] font-mono text-[#64748B] flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-1">
                      <span>Target: {liveForecast.target_candle_utc.slice(5, 16).replace("T", " ")} UTC</span>
                      <span>Source: Binance 1H</span>
                    </div>
                    {isSnapshotForecast && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-[10px] font-mono text-amber-200 leading-relaxed">
                        Historical snapshot from the untouched test set — this is NOT a live forecast.
                        The local Python inference service was unavailable, so the last saved evaluation row
                        is shown for demonstration only.
                      </div>
                    )}
                  </>
                ) : liveError ? (
                  <div className="text-xs text-rose-300 font-mono py-4">
                    {liveError}
                  </div>
                ) : (
                  <div className="text-xs text-[#7B849B] font-mono py-4">
                    Loading forecast...
                  </div>
                )}
              </div>

              {/* Selected Model Test Metrics */}
              <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 flex flex-col justify-between">
                  <div className="text-[11px] font-mono text-[#7B849B]">Test MAE</div>
                  <div className="text-xl font-bold font-mono text-white">
                    ${selectedModelReport?.test_metrics.mae.toLocaleString()}
                  </div>
                  <div className="text-[10px] font-mono text-[#64748B]">
                    MAPE: {selectedModelReport?.test_metrics.mape_pct}%
                  </div>
                </div>

                <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 flex flex-col justify-between">
                  <div className="text-[11px] font-mono text-[#7B849B]">Test RMSE</div>
                  <div className="text-xl font-bold font-mono text-white">
                    ${selectedModelReport?.test_metrics.rmse.toLocaleString()}
                  </div>
                  <div className="text-[10px] font-mono text-[#64748B]">
                    Test: {selectedModelReport?.test_metrics.n_samples} candles
                  </div>
                </div>

                <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 flex flex-col justify-between">
                  <div className="text-[11px] font-mono text-[#7B849B]">Directional Acc</div>
                  <div className="text-xl font-bold font-mono text-emerald-400">
                    {selectedModelReport?.test_metrics.directional_accuracy_pct !== null &&
                    selectedModelReport?.test_metrics.directional_accuracy_pct !== undefined
                      ? `${selectedModelReport.test_metrics.directional_accuracy_pct.toFixed(2)}%`
                      : "N/A (ΔP = 0)"}
                  </div>
                  <div className="text-[10px] font-mono text-[#64748B]">
                    Validation:{" "}
                    {selectedModelReport?.val_metrics.directional_accuracy_pct !== null &&
                    selectedModelReport?.val_metrics.directional_accuracy_pct !== undefined
                      ? `${selectedModelReport.val_metrics.directional_accuracy_pct.toFixed(2)}%`
                      : "N/A"}
                  </div>
                </div>

                <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 flex flex-col justify-between">
                  <div className="text-[11px] font-mono text-[#7B849B]">Training / Inference</div>
                  <div className="text-xl font-bold font-mono text-sky-400">
                    {selectedModelReport?.test_metrics.training_time_sec.toFixed(3)}s
                  </div>
                  <div className="text-[10px] font-mono text-[#64748B]">
                    Inference: {(((selectedModelReport?.test_metrics.inference_time_sec ?? 0) * 1000)).toFixed(2)}ms · {selectedModelReport?.hardware}
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Actual vs Predicted Chart */}
            <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs sm:text-sm font-bold text-white flex items-center space-x-2">
                  <Activity className="h-4 w-4 text-sky-400" />
                  <span>Actual vs predicted on the untouched test set ({symbol})</span>
                </h2>
                <span className="text-[11px] font-mono text-[#7B849B]">
                  Last trained: {symbolReport.trained_at_utc.replace("T", " ").replace("Z", " UTC")}
                </span>
              </div>
              <MLLabChart points={recentPredictions} selectedModel={selectedModel} symbol={symbol} />
            </div>

            {/* Model Comparison Table */}
            <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs sm:text-sm font-bold text-white flex items-center space-x-2">
                  <Layers className="h-4 w-4 text-indigo-400" />
                  <span>All four models on the test set ({symbolReport.split.test_size} hours)</span>
                </h2>
                <span className="text-[11px] font-mono text-[#7B849B]">
                  Common period: {symbolReport.split.test_range_utc[0].slice(0, 10)} →{" "}
                  {symbolReport.split.test_range_utc[1].slice(0, 10)}
                </span>
              </div>

              <p className="text-[10px] font-mono text-[#64748B] sm:hidden">
                Swipe the table sideways to see all columns.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead>
                    <tr className="border-b border-[#1E2638] text-[#7B849B]">
                      <th className="py-2 pr-3">Model</th>
                      <th className="py-2 px-3">MAE (USD)</th>
                      <th className="py-2 px-3">RMSE (USD)</th>
                      <th className="py-2 px-3">MAPE (%)</th>
                      <th className="py-2 px-3">Dir. Accuracy</th>
                      <th className="py-2 px-3">Train Time</th>
                      <th className="py-2 px-3">Inference (Batch)</th>
                      <th className="py-2 pl-3">Device</th>
                    </tr>
                  </thead>
                  <tbody>
                    {MODELS.map((m) => {
                      const rep = symbolReport.models[m];
                      const tm = rep.test_metrics;
                      const isBestMae = bestMaeModel === m;
                      const isBestDir = bestDirModel === m;
                      return (
                        <tr
                          key={m}
                          onClick={() => setSelectedModel(m)}
                          className={`border-b border-[#1E2638]/60 cursor-pointer transition-colors ${
                            selectedModel === m ? "bg-[#141A29]" : "hover:bg-[#141A29]/50"
                          }`}
                        >
                          <td className="py-2.5 pr-3 font-semibold text-white">
                            {m}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={isBestMae ? "text-emerald-400 font-bold" : "text-[#E2E8F0]"}>
                              ${tm.mae.toFixed(2)}
                            </span>
                            {isBestMae && (
                              <span className="ml-1.5 text-[9px] px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                                BEST
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[#E2E8F0]">${tm.rmse.toFixed(2)}</td>
                          <td className="py-2.5 px-3 text-[#94A3B8]">{tm.mape_pct.toFixed(4)}%</td>
                          <td className="py-2.5 px-3">
                            <span className={isBestDir ? "text-sky-400 font-bold" : "text-[#E2E8F0]"}>
                              {tm.directional_accuracy_pct !== null
                                ? `${tm.directional_accuracy_pct.toFixed(2)}%`
                                : "N/A (ΔP = 0)"}
                            </span>
                            {isBestDir && (
                              <span className="ml-1.5 text-[9px] px-1 py-0.5 rounded bg-sky-500/15 text-sky-300">
                                BEST
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[#94A3B8]">{tm.training_time_sec.toFixed(4)}s</td>
                          <td className="py-2.5 px-3 text-[#94A3B8]">
                            {(tm.inference_time_sec * 1000).toFixed(3)}ms
                          </td>
                          <td className="py-2.5 pl-3 text-[#7B849B] uppercase">{rep.hardware}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Dataset Split + Selected Model Config */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold text-white flex items-center space-x-2">
                  <Database className="h-4 w-4 text-emerald-400" />
                  <span>Data and chronological split (zero leakage)</span>
                </h3>
                <div className="text-xs font-mono space-y-1.5 text-[#94A3B8]">
                  <div className="flex justify-between">
                    <span>Source:</span>
                    <span className="text-white">{symbolReport.dataset.source}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Raw closed 1h candles:</span>
                    <span className="text-white">{symbolReport.dataset.final_observations}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>After 39-feature engineering:</span>
                    <span className="text-white">{symbolReport.dataset.processed_observations}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Train (70%):</span>
                    <span className="text-sky-300">
                      {symbolReport.split.train_size} ({symbolReport.split.train_range_utc[0].slice(0, 10)} →{" "}
                      {symbolReport.split.train_range_utc[1].slice(0, 10)})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Validation (15%):</span>
                    <span className="text-amber-300">
                      {symbolReport.split.val_size} ({symbolReport.split.val_range_utc[0].slice(0, 10)} →{" "}
                      {symbolReport.split.val_range_utc[1].slice(0, 10)})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Test (15%, untouched):</span>
                    <span className="text-emerald-300">
                      {symbolReport.split.test_size} ({symbolReport.split.test_range_utc[0].slice(0, 10)} →{" "}
                      {symbolReport.split.test_range_utc[1].slice(0, 10)})
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold text-white flex items-center space-x-2">
                  <Cpu className="h-4 w-4 text-sky-400" />
                  <span>Selected model configuration ({selectedModel})</span>
                </h3>
                <pre className="text-[11px] font-mono bg-[#0B0E14] border border-[#1E2638] rounded-lg p-3 overflow-x-auto text-sky-200 max-h-48">
                  {JSON.stringify(selectedModelReport?.config || {}, null, 2)}
                </pre>
              </div>
            </div>

            {/* Hyperparameter Optimization Table */}
            <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs sm:text-sm font-bold text-white flex items-center space-x-2">
                  <SlidersHorizontal className="h-4 w-4 text-amber-400" />
                  <span>Hyperparameter optimization experiment log ({experiments.length})</span>
                </h3>
                <div className="flex flex-wrap gap-1">
                  {["ALL", "Linear Regression", "Random Forest", "LSTM"].map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setOptFilter(f)}
                      className={`px-2.5 py-1 rounded text-[11px] font-mono ${
                        optFilter === f
                          ? "bg-amber-500 text-slate-950 font-bold"
                          : "bg-[#141A29] text-[#7B849B] hover:text-white"
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <p className="text-[10px] font-mono text-[#64748B] sm:hidden">
                Swipe the table sideways to see all columns.
              </p>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="sticky top-0 bg-[#0E131F]">
                    <tr className="border-b border-[#1E2638] text-[#7B849B]">
                      <th className="py-2 pr-3">ID</th>
                      <th className="py-2 px-2">Model</th>
                      <th className="py-2 px-2">Val MAE</th>
                      <th className="py-2 px-2">Val RMSE</th>
                      <th className="py-2 px-2">Val DirAcc</th>
                      <th className="py-2 px-2">Time</th>
                      <th className="py-2 px-2">Hyperparameters</th>
                      <th className="py-2 pl-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredExperiments.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-[#7B849B]">
                          No experiments match the selected filter ({optFilter}).
                        </td>
                      </tr>
                    ) : (
                      filteredExperiments.map((exp) => (
                      <tr
                        key={exp.experiment_id}
                        className={`border-b border-[#1E2638]/50 ${
                          exp.selected ? "bg-emerald-500/10" : ""
                        }`}
                      >
                        <td className="py-1.5 pr-3 text-white whitespace-nowrap">{exp.experiment_id}</td>
                        <td className="py-1.5 px-2 text-[#CBD5E1] whitespace-nowrap">{exp.model}</td>
                        <td className="py-1.5 px-2 text-white">${exp.val_mae.toFixed(2)}</td>
                        <td className="py-1.5 px-2 text-[#94A3B8]">${exp.val_rmse.toFixed(2)}</td>
                        <td className="py-1.5 px-2 text-[#94A3B8]">
                          {exp.val_directional_accuracy !== null
                            ? `${exp.val_directional_accuracy.toFixed(2)}%`
                            : "N/A"}
                        </td>
                        <td className="py-1.5 px-2 text-[#94A3B8]">{exp.training_time_sec.toFixed(2)}s</td>
                        <td className="py-1.5 px-2 text-[#7B849B] max-w-md truncate">
                          {JSON.stringify(exp.hyperparameters)}
                        </td>
                        <td className="py-1.5 pl-2 whitespace-nowrap">
                          {exp.selected ? (
                            <span className="inline-flex items-center space-x-1 text-emerald-400 font-bold">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>SELECTED</span>
                            </span>
                          ) : (
                            <span className="text-[#64748B]">{exp.status}</span>
                          )}
                        </td>
                      </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Generated Matplotlib Research Charts */}
            {availablePlots.length > 0 && (
              <div className="bg-[#0E131F] border border-[#1E2638] rounded-xl p-4 space-y-3">
                <h3 className="text-xs sm:text-sm font-bold text-white flex items-center space-x-2">
                  <FlaskConical className="h-4 w-4 text-sky-400" />
                  <span>Research report plots (Matplotlib)</span>
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {availablePlots.map((plotFile) => (
                    <div key={plotFile} className="bg-[#0B0E14] border border-[#1E2638] rounded-lg p-2 space-y-1.5">
                      <div className="text-[11px] font-mono text-[#94A3B8] px-1">{plotFile}</div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/ml-lab/plot?file=${encodeURIComponent(plotFile)}`}
                        alt={plotFile}
                        className="w-full h-auto rounded border border-[#141A29]"
                        loading="lazy"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
