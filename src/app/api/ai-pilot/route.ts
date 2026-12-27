import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AI_PILOT_UNIVERSE, getAiPilotDashboardState, updateAiPilot } from "@/core/ai-pilot/engine";
import { getAiPilotAccount, mutateAiPilotAccount, resetAiPilotAccount } from "@/core/ai-pilot/storage";
import { getCachedExternalRadarSnapshot, getExternalRadarSnapshot } from "@/core/external/radar";
import { getMarketCandles } from "@/core/data/market-feed";
import { fetchBinanceFundingRate } from "@/core/data/binance";
import { verifyAdminAuthorization } from "@/core/security/admin-auth";
import { rateLimitDistributed } from "@/core/http/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("cycle") }),
  z.object({ action: z.literal("reset") }),
  z.object({ action: z.literal("emergency_stop"), enabled: z.boolean(), reason: z.string().max(200).optional() }),
  z.object({ action: z.literal("rollback_model"), targetVersion: z.enum(["champion-v1", "challenger-v1", "challenger-v2"]), reason: z.string().max(200).optional() }),
  z.object({ action: z.literal("set_filter_mode"), filterMode: z.enum(["ml_filter", "ml_shadow_only"]) }),
]);

function loadResearchBenchmarks() {
  try {
    const dir = path.join(process.cwd(), "research", "ai_pilot", "results");
    const readJson = (name: string) => {
      const p = path.join(dir, name);
      return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf-8")) : null;
    };
    const readCsv = (name: string) => {
      const p = path.join(dir, name);
      if (!fs.existsSync(p)) return [];
      const lines = fs.readFileSync(p, "utf-8").trim().split("\n");
      if (lines.length < 2) return [];
      const headers = lines[0].split(",");
      return lines.slice(1).map((line) => {
        const vals = line.split(",");
        const obj: Record<string, string | number> = {};
        headers.forEach((h, idx) => {
          const v = vals[idx] ?? "";
          const n = Number(v);
          obj[h] = v !== "" && Number.isFinite(n) ? n : v;
        });
        return obj;
      });
    };
    return {
      ablation: readCsv("ablation_comparison.csv"),
      baseCurve: readJson("equity_A_Base_No_AI_oos.json") ?? [],
      aiCurve: readJson("equity_D_AI_Pilot_Both_oos.json") ?? [],
      featureImportance: readJson("feature_importance.json") ?? [],
      calibrationCurve: readJson("calibration_curve.json"),
      benchmarks: readJson("benchmarks.json"),
    };
  } catch {
    return { ablation: [], baseCurve: [], aiCurve: [], featureImportance: [], calibrationCurve: null, benchmarks: null };
  }
}

export async function GET() {
  try {
    const state = await getAiPilotDashboardState();
    const research = loadResearchBenchmarks();
    const externalRadar =
      state.account.externalRadar ??
      (await getCachedExternalRadarSnapshot().catch(() => null)) ??
      (await getExternalRadarSnapshot().catch(() => null));
    return NextResponse.json(
      { success: true, mode: "PAPER TRADING", ...state, research, externalRadar },
      { headers: NO_CACHE }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to load AI Pilot state" },
      { status: 500, headers: NO_CACHE }
    );
  }
}

export async function POST(request: NextRequest) {
  const limited = await rateLimitDistributed(request, "ai-pilot", 20, 60_000);
  if (limited) return limited;

  const auth = verifyAdminAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json({ success: false, error: auth.reason || "Unauthorized" }, { status: 401, headers: NO_CACHE });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid JSON" }, { status: 400, headers: NO_CACHE });
  }

  const parsed = postSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid action payload" }, { status: 400, headers: NO_CACHE });
  }

  try {
    if (parsed.data.action === "reset") {
      const account = await resetAiPilotAccount();
      return NextResponse.json({ success: true, account }, { headers: NO_CACHE });
    }
    if (parsed.data.action === "emergency_stop") {
      const { enabled, reason } = parsed.data;
      const { account } = await mutateAiPilotAccount((acc) => {
        acc.emergencyStop = enabled;
        acc.emergencyStopReason = enabled ? reason || "Остановлено администратором" : undefined;
        acc.status = enabled ? "RISK_PAUSED" : acc.positions.length ? "ONLINE" : "WAITING";
        acc.statusMessageRu = enabled
          ? "Emergency Stop активирован: новые входы остановлены, открытые позиции сопровождаются."
          : "Emergency Stop снят: ожидание следующего цикла.";
        return { result: null, modified: true };
      });
      return NextResponse.json({ success: true, account }, { headers: NO_CACHE });
    }
    if (parsed.data.action === "rollback_model") {
      const { targetVersion, reason } = parsed.data;
      const { account } = await mutateAiPilotAccount((acc) => {
        if (acc.activeModelVersion !== targetVersion) {
          acc.challengerSummary.rollbackHistory.unshift({
            timestamp: Date.now(),
            fromVersion: acc.activeModelVersion,
            toVersion: targetVersion,
            reason: reason || "Ручное переключение модели без потери истории",
          });
          acc.activeModelVersion = targetVersion;
        }
        return { result: null, modified: true };
      });
      return NextResponse.json({ success: true, account }, { headers: NO_CACHE });
    }

    if (parsed.data.action === "set_filter_mode") {
      const { filterMode } = parsed.data;
      const { account } = await mutateAiPilotAccount((acc) => {
        acc.filterMode = filterMode;
        return { result: null, modified: true };
      });
      return NextResponse.json({ success: true, account }, { headers: NO_CACHE });
    }

    // Manual cycle trigger (fetch 15m intrabar candles only for currently open positions)
    const feeds: Record<string, any> = {};
    const funding: Record<string, number | null> = {};
    const intrabarFeeds15m: Record<string, any> = {};
    const currentAcc = await getAiPilotAccount().catch(() => null);
    const openAssets = [...new Set((currentAcc?.positions ?? []).map((p) => p.asset))];

    const externalRadarPromise = getExternalRadarSnapshot().catch(() => null);

    await Promise.all([
      ...AI_PILOT_UNIVERSE.map(async (sym) => {
        try {
          const [bars, fr] = await Promise.all([
            getMarketCandles(sym, "4h", 230, true),
            fetchBinanceFundingRate(sym),
          ]);
          if (bars.length >= 206) feeds[sym] = bars;
          funding[sym] = fr;
        } catch {
          // Partial feeds are handled gracefully as DEGRADED
        }
      }),
      ...openAssets.map(async (sym) => {
        try {
          const bars15m = await getMarketCandles(sym, "15m", 16, true);
          if (bars15m.length > 0) intrabarFeeds15m[sym] = bars15m;
        } catch {
          // Optional intrabar check degrades gracefully to 4H/live price
        }
      }),
    ]);
    const externalRadar = await externalRadarPromise;
    const status = await updateAiPilot(feeds, funding, intrabarFeeds15m, externalRadar);
    const state = await getAiPilotDashboardState();
    return NextResponse.json({ success: true, cycleStatus: status, ...state, externalRadar }, { headers: NO_CACHE });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error?.message || "Action failed" }, { status: 500, headers: NO_CACHE });
  }
}
