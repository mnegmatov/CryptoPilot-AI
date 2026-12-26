import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BreakoutPaperService } from "@/core/breakout-paper/service";
import { getRequestId, logInfo, logWarn } from "@/core/observability/logger";
import { isLockContentionError } from "@/core/storage/redis-lock";
import { rateLimitDistributed } from "@/core/http/rate-limit";
import { verifyAdminAuthorization } from "@/core/security/admin-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const actionSchema = z.object({
  action: z.enum(["cycle", "reset"]).optional().default("cycle"),
});

/**
 * Breakout V2-AD paper-trading dashboard API.
 * GET is read-only; POST runs an explicit cycle or resets the demo account.
 */
export async function GET() {
  try {
    const [account, snapshots] = await Promise.all([
      BreakoutPaperService.getAccount(),
      BreakoutPaperService.getSnapshots(60),
    ]);

    return NextResponse.json({
      success: true,
      model: "Breakout V2-AD",
      mode: "PAPER TRADING",
      account,
      snapshots,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to load Breakout Paper account" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const limited = await rateLimitDistributed(request, "breakout", 30, 60_000);
  if (limited) return limited;

  const requestId = getRequestId(request);
  const startedAt = Date.now();

  const auth = verifyAdminAuthorization(request);
  if (!auth.authorized) {
    logWarn("breakout.unauthorized", { requestId });
    return NextResponse.json(
      { success: false, error: auth.reason || "Unauthorized: Admin secret required for state-changing bot operations" },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json().catch(() => ({}));
  } catch {
    body = {};
  }

  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "Invalid action. Expected 'cycle' or 'reset'." },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.action === "reset") {
      const resetAccount = await BreakoutPaperService.resetAccount();
      logWarn("breakout.account_reset", { requestId, durationMs: Date.now() - startedAt });
      return NextResponse.json({
        success: true,
        message: "Breakout Paper Trading account reset to initial $10,000",
        account: resetAccount,
      });
    }

    const report = await BreakoutPaperService.executeCycle();
    const snapshots = await BreakoutPaperService.getSnapshots(60);

    logInfo("breakout.manual_cycle", {
      requestId,
      skipped: Boolean(report.skipped),
      opened: report.openedPositionsThisCycle.length,
      closed: report.closedTradesThisCycle.length,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({
      success: true,
      message: "Breakout Paper Trading cycle executed successfully",
      report,
      snapshots,
    });
  } catch (error: any) {
    if (isLockContentionError(error)) {
      return NextResponse.json(
        { success: false, error: "Another Breakout cycle is currently running. Please retry shortly." },
        { status: 409 }
      );
    }

    logWarn("breakout.operation_failed", {
      requestId,
      error: error?.message || String(error),
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      { success: false, error: error.message || "Action failed" },
      { status: 500 }
    );
  }
}
