import type { Redis } from "@upstash/redis";
import { NextRequest, NextResponse } from "next/server";
import { getRedisClient } from "../paper/storage";

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let lastSweep = 0;
let customRateLimitRedis: Redis | null | undefined = undefined;

export function setCustomRateLimitRedisClient(client: Redis | null | undefined) {
  customRateLimitRedis = client;
}

function getActiveRateLimitRedis(): Redis | null {
  if (customRateLimitRedis !== undefined) return customRateLimitRedis;
  return getRedisClient();
}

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

/**
 * Distributed fixed-window rate limiter backed by Upstash Redis when configured.
 * Falls back gracefully to the in-memory limiter in local dev or if Redis errors.
 */
export async function rateLimitDistributed(
  request: NextRequest,
  route: string,
  limit: number,
  windowMs: number
): Promise<NextResponse | null> {
  const redis = getActiveRateLimitRedis();
  if (!redis) {
    return rateLimit(request, route, limit, windowMs);
  }

  const now = Date.now();
  const bucket = Math.floor(now / windowMs);
  const redisKey = `cryptopilot:rl:${route}:${clientKey(request)}:${bucket}`;

  try {
    const count = await redis.incr(redisKey);
    if (count === 1) {
      await redis.pexpire(redisKey, windowMs);
    }
    if (count <= limit) return null;

    const retryAfterSeconds = Math.max(1, Math.ceil(((bucket + 1) * windowMs - now) / 1000));
    return NextResponse.json(
      {
        success: false,
        error: "Too many requests. Try again shortly.",
        code: "RATE_LIMITED",
        timestamp: now,
      },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
    );
  } catch {
    return rateLimit(request, route, limit, windowMs);
  }
}
