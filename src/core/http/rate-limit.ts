import { NextRequest, NextResponse } from "next/server";

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let lastSweep = 0;

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function clientKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip") || "unknown";
}

/**
 * Fixed-window, in-memory rate limiter.
 *
 * Scope is a single Node process: it does not coordinate across serverless
 * instances or restarts. It is a guard against accidental request storms from
 * one client, not a distributed quota.
 */
export function rateLimit(
  request: NextRequest,
  route: string,
  limit: number,
  windowMs: number
): NextResponse | null {
  const now = Date.now();
  sweep(now);

  const key = `${route}:${clientKey(request)}`;
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }

  existing.count += 1;
  if (existing.count <= limit) return null;

  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  return NextResponse.json(
    {
      success: false,
      error: "Too many requests. Try again shortly.",
      code: "RATE_LIMITED",
      timestamp: now,
    },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
  );
}
