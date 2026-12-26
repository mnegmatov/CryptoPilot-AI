import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { NextRequest, NextResponse } from "next/server";
import { normalizeMLLabSymbol } from "@/lib/ml-lab";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const symbol = normalizeMLLabSymbol(searchParams.get("symbol"));

  // 1. Try optional local Python HTTP API (ml_prediction/scripts/serve_api.py)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const resp = await fetch(`http://127.0.0.1:8001/predict?symbol=${symbol}`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (resp.ok) {
      const payload = await resp.json();
      if (payload.success) {
        return NextResponse.json({
          ...payload,
          isLive: true,
          inferenceMode: "local_python_api",
        });
      }
    }
  } catch {
    // Optional local Python API not running; try direct venv script next
  }

  // 2. Try direct local virtualenv script execution (safe execFile with allowlisted symbol)
  const mlRoot = path.resolve(process.cwd(), "ml_prediction");
  const venvPython = path.join(mlRoot, ".venv", "bin", "python");
  const scriptPath = path.join(mlRoot, "scripts", "predict_live.py");

  if (fs.existsSync(venvPython) && fs.existsSync(scriptPath)) {
    try {
      const { stdout } = await execFileAsync(
        venvPython,
        [scriptPath, "--symbol", symbol],
        {
          cwd: process.cwd(),
          timeout: 15000,
          maxBuffer: 1024 * 1024,
        }
      );
      const parsed = JSON.parse(stdout);
      return NextResponse.json({
        success: true,
        ...parsed,
        isLive: true,
        inferenceMode: "local_python_cli",
      });
    } catch {
      // Fall through cleanly to saved snapshot fallback
    }
  }

  // 3. Fallback to latest saved test evaluation snapshot
  try {
    const predsPath = path.join(mlRoot, "results", "predictions", `${symbol}_test_predictions_recent.json`);
    if (!fs.existsSync(predsPath)) {
      return NextResponse.json(
        { success: false, error: "No saved ML predictions available." },
        { status: 404 }
      );
    }
    const rows = JSON.parse(fs.readFileSync(predsPath, "utf-8"));
    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json(
        { success: false, error: "Saved ML predictions file is empty." },
        { status: 404 }
      );
    }
    const last = rows[rows.length - 1];
    const baseClose = Number(last.prev_close);

    const buildEntry = (pred: number) => {
      const delta = pred - baseClose;
      const pct = baseClose > 0 ? (delta / baseClose) * 100 : 0;
      return {
        predicted_close: Number(pred.toFixed(4)),
        delta_usd: Number(delta.toFixed(4)),
        delta_pct: Number(pct.toFixed(4)),
        direction: delta > 0 ? "UP" : delta < 0 ? "DOWN" : "FLAT",
      };
    };

    const predictions = {
      "Naive Persistence": buildEntry(Number(last.pred_naive_persistence)),
      "Linear Regression": buildEntry(Number(last.pred_linear_regression)),
      "Random Forest": buildEntry(Number(last.pred_random_forest)),
      LSTM: buildEntry(Number(last.pred_lstm)),
    };

    return NextResponse.json({
      success: true,
      symbol,
      interval: "1h",
      source: "Saved Test-Set Evaluation Snapshot",
      inferenceMode: "saved_snapshot",
      isLive: false,
      isHistoricalSnapshot: true,
      actual_close: Number(last.actual_close),
      generated_at_utc: last.target_timestamp_utc,
      latest_closed_candle_utc: last.timestamp_utc,
      latest_close: baseClose,
      target_candle_utc: last.target_timestamp_utc,
      predictions,
      recent_candles: rows.slice(-48).map((r: any) => ({
        open_time: r.open_time,
        timestamp_utc: r.timestamp_utc,
        close: r.prev_close,
      })),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || "Prediction failed" },
      { status: 500 }
    );
  }
}
