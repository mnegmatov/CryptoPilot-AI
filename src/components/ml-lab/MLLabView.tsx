"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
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
  isLive: boolean;
  symbol: string;
  source: string;
  inferenceMode: string;
  generated_at_utc: string;
  latest_closed_candle_utc: string;
  latest_close: number;
  target_candle_utc: string;
  predictions: Record<MLModelKey, LivePredictionEntry>;
}

interface HistoricalSnapshot {
  isHistoricalSnapshot: true;
  symbol: string;
  interval: string;
  source: string;
  latest_closed_candle_utc: string;
  latest_close: number;
  actual_close: number;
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
  const [totalExperimentsCount, setTotalExperimentsCount] = useState<number>(0);
  const [recentPredictions, setRecentPredictions] = useState<PredictionPoint[]>([]);
  const [availablePlots, setAvailablePlots] = useState<string[]>([]);

  const [liveForecast, setLiveForecast] = useState<LivePredictionResponse | null>(null);
  const [historicalSnapshot, setHistoricalSnapshot] = useState<HistoricalSnapshot | null>(null);
  const [loadingLive, setLoadingLive] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const resultId = useRef(0);
  const forecastId = useRef(0);
  const loadLabData = useCallback(async (sym: "BTCUSDT" | "ETHUSDT") => {
    const id = ++resultId.current;
    setLoadingResults(true);
    setResultsError(null);
    try {
      const res = await fetch(`/api/ml-lab/results?symbol=${sym}`, { cache: "no-store" });
      const data = await res.json();
      if (id !== resultId.current) return;
      if (!data.success) {
        throw new Error(data.error || "Не удалось загрузить результаты ML-лаборатории");
      }
      setSummary(data.summary);
      setExperiments(data.experiments || []);
      setTotalExperimentsCount(
        Number(
          data.experimentCounts?.totalAcrossSymbols ??
            data.summary?.experiment_counts?.total_across_symbols ??
            (data.experiments?.length || 0)
        )
      );
      setRecentPredictions(data.recentPredictions || []);
      setAvailablePlots(data.availablePlots || []);
    } catch (err: any) {
      if (id !== resultId.current) return;
      setResultsError(err.message || "Ошибка загрузки данных ML-исследования");
    } finally {
      if (id === resultId.current) setLoadingResults(false);
    }
  }, []);

  const loadLiveForecast = useCallback(async (sym: "BTCUSDT" | "ETHUSDT") => {
    const id = ++forecastId.current;
    setLoadingLive(true);
    setLiveError(null);
    setLiveForecast(null);
    setHistoricalSnapshot(null);
    try {
      const res = await fetch(`/api/ml-lab/predict?symbol=${sym}`, { cache: "no-store" });
      const data = await res.json();
      if (id !== forecastId.current) return;
      const isLivePayload =
        data.isLive === true ||
        data.inferenceMode === "local_python_api" ||
        data.inferenceMode === "local_python_cli";
      if (res.ok && data.success && isLivePayload) {
        setLiveForecast(data);
      } else {
        setLiveError(data.error || "Онлайн-прогноз недоступен. Для расчёта нужен локальный сервис Python.");
        if (data.inferenceMode === "saved_snapshot" && Number.isFinite(data.actual_close)) {
          setHistoricalSnapshot(data);
        } else if (data.historicalSnapshot?.isHistoricalSnapshot) {
          setHistoricalSnapshot(data.historicalSnapshot);
        }
      }
    } catch (err: any) {
      if (id !== forecastId.current) return;
      setLiveError(err?.message || "Ошибка подключения к сервису прогноза");
    } finally {
      if (id === forecastId.current) setLoadingLive(false);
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
    return MODELS.reduce(
      (best, m) =>
        symbolReport.models[m].test_metrics.mae < symbolReport.models[best].test_metrics.mae
          ? m
          : best,
      MODELS[0]
    );
  }, [symbolReport]);

  const bestDirModel = useMemo(() => {
    if (!symbolReport) return null;
    const directionalModels = MODELS.filter(
      (m) => symbolReport.models[m].test_metrics.directional_accuracy_pct !== null
    );
    if (directionalModels.length === 0) return null;
    return directionalModels.reduce(
      (best, m) =>
        (symbolReport.models[m].test_metrics.directional_accuracy_pct ?? -Infinity) >
        (symbolReport.models[best].test_metrics.directional_accuracy_pct ?? -Infinity)
          ? m
          : best,
      directionalModels[0]
    );
  }, [symbolReport]);

  const filteredExperiments = useMemo(() => {
    if (optFilter === "ALL") return experiments;
    return experiments.filter((e) => e.model === optFilter);
  }, [experiments, optFilter]);

  const selectedLivePrediction = liveForecast?.predictions?.[selectedModel];

  return (
    <div className="flex-1 bg-[#0C0D0F] overflow-y-auto terminal-panel-scroll pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full max-w-full min-w-0">
      <div className="max-w-7xl mx-auto p-3.5 sm:p-6 space-y-5">
        {/* Clean Carbon Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#24272E] pb-4">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-[#F3F4F6] tracking-tight">
              ML-прогноз цены (t+1)
            </h1>
            <p className="text-xs text-[#8E95A2]">
              Сравнение моделей Naive, Linear Regression, Random Forest и LSTM на часовых свечах. Только исследование — не торговый сигнал.
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadLiveForecast(symbol)}
            disabled={loadingLive}
            className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-md bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F] text-xs font-semibold flex items-center justify-center gap-2 shrink-0 disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingLive ? "animate-spin" : ""}`} />
            <span>Обновить прогноз</span>
          </button>
        </div>

        {/* Selectors Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="inline-flex bg-[#131518] p-0.5 rounded-md border border-[#24272E] self-start">
            {(["BTCUSDT", "ETHUSDT"] as const).map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => setSymbol(sym)}
                className={`min-h-[40px] sm:min-h-[32px] px-3 py-1.5 rounded text-xs font-mono font-medium transition-colors active:scale-[0.98] ${
                  symbol === sym
                    ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40 font-semibold"
                    : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
                }`}
              >
                {sym === "BTCUSDT" ? "BTC/USDT" : "ETH/USDT"}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap bg-[#131518] p-0.5 rounded-md border border-[#24272E] gap-0.5 self-start md:self-auto">
            {MODELS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setSelectedModel(m)}
                className={`min-h-[40px] sm:min-h-[32px] px-2.5 py-1.5 rounded text-xs font-medium transition-colors active:scale-[0.98] ${
                  selectedModel === m
                    ? "bg-[#1A1D22] text-[#F59E0B] border border-[#F59E0B]/40 font-semibold"
                    : "text-[#8E95A2] hover:text-[#F3F4F6] border border-transparent"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        {loadingResults ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div className="bg-[#131518] border border-[#24272E] rounded-lg p-4 h-36 animate-pulse" />
              <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="bg-[#131518] border border-[#24272E] rounded-lg p-4 h-36 animate-pulse"
                  />
                ))}
              </div>
            </div>
          </div>
        ) : resultsError || !symbolReport ? (
          <div className="bg-[#131518] border border-[#F43F5E]/35 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-[#F43F5E]">
              {resultsError || "Данные по выбранному символу не найдены."}
            </div>
            <button
              type="button"
              onClick={() => loadLabData(symbol)}
              className="px-3.5 py-1.5 rounded-md bg-[#1A1D22] hover:bg-[#24272E] border border-[#24272E] text-xs text-[#F3F4F6] shrink-0"
            >
              Повторить загрузку
            </button>
          </div>
        ) : (
          <>
            {/* Live Next-Hour Forecast + 4 Test Metrics */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div className="bg-[#131518] border border-[#24272E] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F3F4F6]">
                    {historicalSnapshot ? "Тестовая свеча (1ч)" : "Прогноз следующей свечи (1ч)"}
                  </span>
                  {liveForecast?.isLive ? (
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-[#10B981]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
                      LIVE
                    </span>
                  ) : historicalSnapshot ? (
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]">
                      Сохранённый отчёт
                    </span>
                  ) : liveError ? (
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-[#323640] bg-[#1A1D22] text-[#8E95A2]">
                      Нужен Python
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-[#8E95A2]">Загрузка...</span>
                  )}
                </div>

                {liveForecast && selectedLivePrediction ? (
                  <>
                    <div className="grid grid-cols-2 gap-3 pt-1 border-t border-[#24272E]">
                      <div className="pt-2">
                        <div className="text-[11px] text-[#8E95A2]">Факт</div>
                        <div className="text-base font-semibold font-mono tabular-nums text-[#F3F4F6] mt-0.5">
                          ${liveForecast.latest_close.toLocaleString()}
                        </div>
                        <div className="text-[10px] font-mono text-[#5F6673] mt-0.5">
                          {liveForecast.latest_closed_candle_utc.slice(5, 16).replace("T", " ")} UTC
                        </div>
                      </div>
                      <div className="pt-2">
                        <div className="text-[11px] text-[#8E95A2]">
                          Прогноз ({selectedModel})
                        </div>
                        <div className="text-base font-semibold font-mono tabular-nums text-[#F59E0B] mt-0.5">
                          ${selectedLivePrediction.predicted_close.toLocaleString()}
                        </div>
                        <div
                          className={`text-[11px] font-mono tabular-nums mt-0.5 flex items-center gap-1 ${
                            selectedLivePrediction.delta_usd > 0
                              ? "text-[#10B981]"
                              : selectedLivePrediction.delta_usd < 0
                              ? "text-[#F43F5E]"
                              : "text-[#8E95A2]"
                          }`}
                        >
                          {selectedLivePrediction.delta_usd >= 0 ? (
                            <TrendingUp className="h-3 w-3" />
                          ) : (
                            <TrendingDown className="h-3 w-3" />
                          )}
                          <span>
                            {selectedLivePrediction.delta_usd >= 0 ? "+" : ""}
                            {selectedLivePrediction.delta_pct.toFixed(3)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  </>
                ) : liveError ? (
                  <div className="space-y-2 pt-2 border-t border-[#24272E] text-xs">
                    <p className="text-[#8E95A2] leading-relaxed">{liveError}</p>
                    {historicalSnapshot && historicalSnapshot.predictions?.[selectedModel] && (
                      <div className="text-[11px] font-mono tabular-nums text-[#8E95A2] pt-2 border-t border-[#24272E]/70">
                        <div className="text-[#F59E0B] mb-1">{new Date(historicalSnapshot.target_candle_utc).toLocaleString("ru-RU")} · {selectedModel}</div>
                        <div>
                          Факт ${historicalSnapshot.actual_close.toLocaleString()} · Прогноз $
                          {historicalSnapshot.predictions[selectedModel].predicted_close.toLocaleString()}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#8E95A2] py-3">
                    Запуск Python-инференса по свежим свечам Binance...
                  </p>
                )}
              </div>

              <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#131518] border border-[#24272E] rounded-lg p-3.5 flex flex-col justify-between">
                  <div className="text-[11px] text-[#8E95A2]">Test MAE</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-[#F3F4F6] my-1">
                    ${selectedModelReport?.test_metrics.mae.toLocaleString()}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#5F6673]">
                    MAPE {selectedModelReport?.test_metrics.mape_pct}%
                  </div>
                </div>

                <div className="bg-[#131518] border border-[#24272E] rounded-lg p-3.5 flex flex-col justify-between">
                  <div className="text-[11px] text-[#8E95A2]">Test RMSE</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-[#F3F4F6] my-1">
                    ${selectedModelReport?.test_metrics.rmse.toLocaleString()}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#5F6673]">
                    n = {selectedModelReport?.test_metrics.n_samples}
                  </div>
                </div>

                <div className="bg-[#131518] border border-[#24272E] rounded-lg p-3.5 flex flex-col justify-between">
                  <div className="text-[11px] text-[#8E95A2]">Точность направления</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-[#10B981] my-1">
                    {selectedModelReport?.test_metrics.directional_accuracy_pct !== null &&
                    selectedModelReport?.test_metrics.directional_accuracy_pct !== undefined
                      ? `${selectedModelReport.test_metrics.directional_accuracy_pct.toFixed(2)}%`
                      : "N/A"}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#5F6673]">
                    Вал.{" "}
                    {selectedModelReport?.val_metrics.directional_accuracy_pct !== null &&
                    selectedModelReport?.val_metrics.directional_accuracy_pct !== undefined
                      ? `${selectedModelReport.val_metrics.directional_accuracy_pct.toFixed(2)}%`
                      : "N/A"}
                  </div>
                </div>

                <div className="bg-[#131518] border border-[#24272E] rounded-lg p-3.5 flex flex-col justify-between">
                  <div className="text-[11px] text-[#8E95A2]">Обучение</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-[#F59E0B] my-1">
                    {selectedModelReport?.test_metrics.training_time_sec.toFixed(2)}s
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#5F6673] truncate">
                    {((selectedModelReport?.test_metrics.inference_time_sec ?? 0) * 1000).toFixed(1)}ms · {selectedModelReport?.hardware}
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Chart */}
            <div className="bg-[#131518] border border-[#24272E] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
                  Факт и прогноз на тестовой выборке ({symbol})
                </h2>
                <span className="text-[11px] font-mono text-[#5F6673]">
                  Обучено {symbolReport.trained_at_utc.slice(0, 16).replace("T", " ")} UTC
                </span>
              </div>
              <MLLabChart points={recentPredictions} selectedModel={selectedModel} symbol={symbol} />
            </div>

            {/* Model Comparison Table */}
            <div className="bg-[#131518] border border-[#24272E] rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
                  Сравнение моделей ({symbolReport.split.test_size} ч.)
                </h2>
                <span className="text-[11px] font-mono text-[#5F6673]">
                  {symbolReport.split.test_range_utc[0].slice(0, 10)} →{" "}
                  {symbolReport.split.test_range_utc[1].slice(0, 10)}
                </span>
              </div>

              <div className="md:hidden space-y-2">
                {MODELS.map((m) => {
                  const rep = symbolReport.models[m];
                  const tm = rep.test_metrics;
                  const isBestMae = bestMaeModel === m;
                  const isBestDir = bestDirModel === m;
                  const isSelected = selectedModel === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSelectedModel(m)}
                      className={`w-full text-left rounded-lg border p-3 space-y-2 transition-colors ${
                        isSelected
                          ? "bg-[#1A1D22] border-[#F59E0B]/60"
                          : "bg-[#0C0D0F] border-[#24272E] hover:border-[#323640]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#F3F4F6]">{m}</span>
                        <span className={`font-mono tabular-nums text-xs font-semibold ${isBestDir ? "text-[#F59E0B]" : "text-[#CBD5E1]"}`}>
                          {tm.directional_accuracy_pct !== null
                            ? `${tm.directional_accuracy_pct.toFixed(2)}%`
                            : "N/A"}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                        <div>
                          <span className="text-[#8E95A2] font-sans block">MAE</span>
                          <span className={isBestMae ? "text-[#10B981] font-semibold" : "text-[#F3F4F6]"}>
                            ${tm.mae.toFixed(2)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#8E95A2] font-sans block">RMSE</span>
                          <span className="text-[#F3F4F6]">${tm.rmse.toFixed(2)}</span>
                        </div>
                        <div className="text-right">
                          <span className="text-[#8E95A2] font-sans block">Обучение</span>
                          <span className="text-[#8E95A2]">{tm.training_time_sec.toFixed(2)}s</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#24272E] text-[#8E95A2]">
                      <th className="py-2 pr-3 font-medium">Модель</th>
                      <th className="py-2 px-3 font-medium">MAE</th>
                      <th className="py-2 px-3 font-medium">RMSE</th>
                      <th className="py-2 px-3 font-medium">MAPE</th>
                      <th className="py-2 px-3 font-medium">Направление</th>
                      <th className="py-2 px-3 font-medium">Обучение</th>
                      <th className="py-2 pl-3 font-medium text-right">Инференс</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono tabular-nums divide-y divide-[#24272E]/70">
                    {MODELS.map((m) => {
                      const rep = symbolReport.models[m];
                      const tm = rep.test_metrics;
                      const isBestMae = bestMaeModel === m;
                      const isBestDir = bestDirModel === m;
                      return (
                        <tr
                          key={m}
                          onClick={() => setSelectedModel(m)}
                          className={`cursor-pointer transition-colors ${
                            selectedModel === m ? "bg-[#1A1D22]" : "hover:bg-[#1A1D22]/50"
                          }`}
                        >
                          <td className="py-2.5 pr-3 font-sans font-semibold text-[#F3F4F6]">
                            {m}
                          </td>
                          <td className={`py-2.5 px-3 ${isBestMae ? "text-[#10B981] font-semibold" : "text-[#F3F4F6]"}`}>
                            ${tm.mae.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-3 text-[#F3F4F6]">${tm.rmse.toFixed(2)}</td>
                          <td className="py-2.5 px-3 text-[#8E95A2]">{tm.mape_pct.toFixed(4)}%</td>
                          <td className={`py-2.5 px-3 ${isBestDir ? "text-[#F59E0B] font-semibold" : "text-[#F3F4F6]"}`}>
                            {tm.directional_accuracy_pct !== null
                              ? `${tm.directional_accuracy_pct.toFixed(2)}%`
                              : "N/A"}
                          </td>
                          <td className="py-2.5 px-3 text-[#8E95A2]">{tm.training_time_sec.toFixed(3)}s</td>
                          <td className="py-2.5 pl-3 text-[#8E95A2] text-right">
                            {(tm.inference_time_sec * 1000).toFixed(2)}ms
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Collapsible Research Details */}
            <details className="bg-[#131518] border border-[#24272E] rounded-lg group">
              <summary className="px-4 py-3 text-xs font-medium text-[#8E95A2] hover:text-[#F3F4F6] cursor-pointer flex items-center justify-between list-none">
                <span>
                  Детали выборки, конфигурация и журнал оптимизации ({experiments.length} / {totalExperimentsCount})
                </span>
                <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
              </summary>

              <div className="px-4 pb-4 pt-3 border-t border-[#24272E] space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5 text-[#8E95A2]">
                    <div className="font-semibold text-[#F3F4F6] mb-2">Разбиение данных</div>
                    <div className="flex justify-between">
                      <span>Источник</span>
                      <span className="font-mono text-[#F3F4F6]">{symbolReport.dataset.source}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Наблюдений (1ч)</span>
                      <span className="font-mono tabular-nums text-[#F3F4F6]">{symbolReport.dataset.final_observations}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Train (70%)</span>
                      <span className="font-mono tabular-nums text-[#F3F4F6]">{symbolReport.split.train_size}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Validation (15%)</span>
                      <span className="font-mono tabular-nums text-[#F3F4F6]">{symbolReport.split.val_size}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Test (15%)</span>
                      <span className="font-mono tabular-nums text-[#10B981]">{symbolReport.split.test_size}</span>
                    </div>
                  </div>

                  <div>
                    <div className="font-semibold text-[#F3F4F6] mb-2">Конфигурация ({selectedModel})</div>
                    <pre className="text-[11px] font-mono bg-[#0C0D0F] border border-[#24272E] rounded-md p-3 overflow-x-auto text-[#CBD5E1] max-h-44">
                      {JSON.stringify(selectedModelReport?.config || {}, null, 2)}
                    </pre>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F3F4F6]">Журнал экспериментов</span>
                    <div className="flex flex-wrap gap-1">
                      {["ALL", "Linear Regression", "Random Forest", "LSTM"].map((f) => {
                        const count =
                          f === "ALL"
                            ? experiments.length
                            : experiments.filter((e) => e.model === f).length;
                        return (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setOptFilter(f)}
                            className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 rounded text-[11px] border transition-colors ${
                              optFilter === f
                                ? "bg-[#1A1D22] text-[#F59E0B] border-[#F59E0B]/40 font-semibold"
                                : "bg-[#0C0D0F] text-[#8E95A2] hover:text-[#F3F4F6] border-[#24272E]"
                            }`}
                          >
                            {f} ({count})
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="overflow-x-auto max-h-64 overflow-y-auto">
                    <table className="w-full text-left font-mono tabular-nums text-[11px]">
                      <thead className="sticky top-0 bg-[#131518]">
                        <tr className="border-b border-[#24272E] text-[#8E95A2]">
                          <th className="py-2 pr-3 font-sans font-medium">ID</th>
                          <th className="py-2 px-2 font-sans font-medium">Модель</th>
                          <th className="py-2 px-2 font-sans font-medium">Val MAE</th>
                          <th className="py-2 px-2 font-sans font-medium">Val RMSE</th>
                          <th className="py-2 px-2 font-sans font-medium">Время</th>
                          <th className="py-2 pl-2 font-sans font-medium text-right">Статус</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#24272E]/60">
                        {filteredExperiments.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-5 text-center font-sans text-[#8E95A2]">
                              Нет экспериментов для фильтра ({optFilter}).
                            </td>
                          </tr>
                        ) : (
                          filteredExperiments.map((exp) => (
                            <tr
                              key={exp.experiment_id}
                              className={exp.selected ? "bg-[#10B981]/10" : ""}
                            >
                              <td className="py-1.5 pr-3 text-[#F3F4F6] whitespace-nowrap">{exp.experiment_id}</td>
                              <td className="py-1.5 px-2 font-sans text-[#8E95A2] whitespace-nowrap">{exp.model}</td>
                              <td className="py-1.5 px-2 text-[#F3F4F6]">${exp.val_mae.toFixed(2)}</td>
                              <td className="py-1.5 px-2 text-[#8E95A2]">${exp.val_rmse.toFixed(2)}</td>
                              <td className="py-1.5 px-2 text-[#8E95A2]">{exp.training_time_sec.toFixed(2)}s</td>
                              <td className="py-1.5 pl-2 text-right whitespace-nowrap">
                                {exp.selected ? (
                                  <span className="inline-flex items-center gap-1 text-[#10B981] font-sans font-semibold">
                                    <CheckCircle2 className="h-3 w-3" />
                                    Выбрана
                                  </span>
                                ) : (
                                  <span className="font-sans text-[#5F6673]">{exp.status}</span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {availablePlots.length > 0 && (
                  <div className="space-y-2.5 pt-2 border-t border-[#24272E]">
                    <span className="text-xs font-semibold text-[#F3F4F6] block">
                      Графики отчёта
                    </span>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {availablePlots.map((plotFile) => (
                        <div
                          key={plotFile}
                          className="bg-[#0C0D0F] border border-[#24272E] rounded-md p-2 space-y-1.5"
                        >
                          <div className="text-[11px] font-mono text-[#8E95A2] px-1 truncate">
                            {plotFile}
                          </div>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/ml-lab/plot?file=${encodeURIComponent(plotFile)}`}
                            alt={plotFile}
                            className="w-full h-auto rounded border border-[#24272E]/60"
                            loading="lazy"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </details>
          </>
        )}
      </div>
    </div>
  );
};
