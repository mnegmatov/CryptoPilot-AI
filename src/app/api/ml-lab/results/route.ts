import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { normalizeMLLabSymbol } from "@/lib/ml-lab";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const symbol = normalizeMLLabSymbol(searchParams.get("symbol"));

  const mlRoot = path.resolve(process.cwd(), "ml_prediction");
  const summaryPath = path.join(mlRoot, "results", "metrics", "summary.json");
  const optPath = path.join(mlRoot, "results", "experiments", `${symbol}_optimization.json`);
  const predsPath = path.join(mlRoot, "results", "predictions", `${symbol}_test_predictions_recent.json`);

  try {
    if (!fs.existsSync(summaryPath)) {
      return NextResponse.json(
        {
          success: false,
          error: "ML experiment results not found. Run ml_prediction/scripts/run_experiments.py first.",
        },
        { status: 404 }
      );
    }

    const summary = JSON.parse(fs.readFileSync(summaryPath, "utf-8"));
    const experiments = fs.existsSync(optPath)
      ? JSON.parse(fs.readFileSync(optPath, "utf-8"))
      : [];
    const recentPredictions = fs.existsSync(predsPath)
      ? JSON.parse(fs.readFileSync(predsPath, "utf-8"))
      : [];

    const plotsDir = path.join(mlRoot, "plots");
    const availablePlots = fs.existsSync(plotsDir)
      ? fs.readdirSync(plotsDir).filter((f) => f.endsWith(".png"))
      : [];

    return NextResponse.json({
      success: true,
      symbol,
      summary,
      experiments,
      recentPredictions,
      availablePlots,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: error?.message || "Failed to load ML Prediction Lab results",
      },
      { status: 500 }
    );
  }
}
