import { NextResponse } from "next/server";
import { getExecutionReadinessStatus } from "@/core/execution/safety";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

export async function GET() {
  return NextResponse.json(
    {
      success: true,
      readiness: getExecutionReadinessStatus(),
    },
    { headers: NO_CACHE }
  );
}
