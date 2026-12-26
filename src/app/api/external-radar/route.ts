import { NextRequest, NextResponse } from "next/server";
import { getExternalRadarSnapshot } from "@/core/external/radar";
import { rateLimitDistributed } from "@/core/http/rate-limit";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

export async function GET(request: NextRequest) {
  const limited = await rateLimitDistributed(request, "external-radar", 30, 60_000);
  if (limited) return limited;

  const forceRefresh = request.nextUrl.searchParams.get("refresh") === "1";

  try {
    const radar = await getExternalRadarSnapshot({ forceRefresh });
    return NextResponse.json({ success: true, radar }, { headers: NO_CACHE });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || "Failed to load external radar" },
      { status: 500, headers: NO_CACHE }
    );
  }
}
