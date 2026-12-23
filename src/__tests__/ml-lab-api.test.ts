import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { GET as getResults } from "../app/api/ml-lab/results/route";
import { GET as getPredict } from "../app/api/ml-lab/predict/route";
import { GET as getPlot } from "../app/api/ml-lab/plot/route";

describe("ML Prediction Lab API Integration", () => {
  it("serves saved summary, 47 optimization experiments, and test predictions for BTCUSDT and ETHUSDT", async () => {
    for (const symbol of ["BTCUSDT", "ETHUSDT"]) {
      const req = new NextRequest(`http://localhost:3000/api/ml-lab/results?symbol=${symbol}`);
      const res = await getResults(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.symbol).toBe(symbol);
      expect(body.summary?.symbols?.[symbol]).toBeDefined();
      expect(body.summary.symbols[symbol].models["Naive Persistence"].test_metrics.directional_accuracy_pct).toBeNull();
      expect(Array.isArray(body.experiments)).toBe(true);
      expect(body.experiments.length).toBe(47);
      expect(Array.isArray(body.recentPredictions)).toBe(true);
      expect(body.recentPredictions.length).toBeGreaterThan(0);
    }
  });

  it("normalizes unknown symbols safely to BTCUSDT on /api/ml-lab/results", async () => {
    const req = new NextRequest("http://localhost:3000/api/ml-lab/results?symbol=../../etc/passwd");
    const res = await getResults(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.symbol).toBe("BTCUSDT");
  });

  it("returns valid next-hour prediction payload for BTCUSDT via /api/ml-lab/predict", async () => {
    const req = new NextRequest("http://localhost:3000/api/ml-lab/predict?symbol=BTCUSDT");
    const res = await getPredict(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.symbol).toBe("BTCUSDT");
    expect(["local_python_api", "local_python_cli", "saved_snapshot"]).toContain(body.inferenceMode);
    expect(body.isLive).toBe(body.inferenceMode !== "saved_snapshot");
    if (body.inferenceMode === "saved_snapshot") {
      expect(body.isHistoricalSnapshot).toBe(true);
      expect(body.actual_close).toBeGreaterThan(0);
      expect(Date.parse(body.target_candle_utc)).toBeGreaterThan(0);
    }
    expect(body.predictions["Naive Persistence"]).toBeDefined();
    expect(body.predictions["Linear Regression"]).toBeDefined();
    expect(body.predictions["Random Forest"]).toBeDefined();
    expect(body.predictions["LSTM"]).toBeDefined();
  }, 15000);

  it("rejects invalid plot filenames to prevent path traversal", async () => {
    const req = new NextRequest("http://localhost:3000/api/ml-lab/plot?file=../../package.json");
    const res = await getPlot(req);
    expect(res.status).toBe(400);
  });

  it("serves generated matplotlib PNG plot files", async () => {
    const plotPath = path.resolve(process.cwd(), "ml_prediction/plots/model_comparison_btc_eth.png");
    expect(fs.existsSync(plotPath)).toBe(true);

    const req = new NextRequest(
      "http://localhost:3000/api/ml-lab/plot?file=model_comparison_btc_eth.png"
    );
    const res = await getPlot(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
  });
});
