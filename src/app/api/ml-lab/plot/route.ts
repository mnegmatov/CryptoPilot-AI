import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const ALLOWED_PLOTS = new Set([
  "btcusdt_actual_vs_predicted.png",
  "btcusdt_lstm_training_loss.png",
  "ethusdt_actual_vs_predicted.png",
  "ethusdt_lstm_training_loss.png",
  "model_comparison_btc_eth.png",
  "error_distribution_btc_eth.png",
]);

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const file = searchParams.get("file") || "";

  if (!ALLOWED_PLOTS.has(file)) {
    return NextResponse.json({ success: false, error: "Invalid plot filename" }, { status: 400 });
  }

  const plotPath = path.resolve(process.cwd(), "ml_prediction", "plots", file);
  if (!fs.existsSync(plotPath)) {
    return NextResponse.json({ success: false, error: "Plot not found" }, { status: 404 });
  }

  const bytes = fs.readFileSync(plotPath);
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
    },
  });
}
