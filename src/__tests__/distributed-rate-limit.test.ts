import type { Redis } from "@upstash/redis";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { rateLimitDistributed, setCustomRateLimitRedisClient } from "../core/http/rate-limit";

function makeReq(ip: string): NextRequest {
  return new NextRequest("http://localhost:3000/api/test", {
    headers: { "x-forwarded-for": ip },
  });
}

describe("rateLimitDistributed", () => {
  afterEach(() => {
    setCustomRateLimitRedisClient(undefined);
  });

  it("enforces fixed-window limits across requests using Redis incr/pexpire", async () => {
    const counts = new Map<string, number>();
    const expiries = new Map<string, number>();
    const mockRedis = {
      incr: async (k: string) => {
        const next = (counts.get(k) ?? 0) + 1;
        counts.set(k, next);
        return next;
      },
      pexpire: async (k: string, ms: number) => {
        expiries.set(k, ms);
        return 1;
      },
    } as unknown as Redis;

    setCustomRateLimitRedisClient(mockRedis);

    const req = makeReq("10.0.0.1");
    expect(await rateLimitDistributed(req, "dist-test", 2, 60_000)).toBeNull();
    expect(await rateLimitDistributed(req, "dist-test", 2, 60_000)).toBeNull();

    const blocked = await rateLimitDistributed(req, "dist-test", 2, 60_000);
    expect(blocked).not.toBeNull();
    expect(blocked!.status).toBe(429);
    expect(Number(blocked!.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(expiries.size).toBe(1);

    // Different client IP has its own distributed bucket
    expect(await rateLimitDistributed(makeReq("10.0.0.2"), "dist-test", 2, 60_000)).toBeNull();
  });

  it("falls back cleanly to in-memory limiter when Redis throws", async () => {
    const brokenRedis = {
      incr: async () => {
        throw new Error("Redis unavailable");
      },
      pexpire: async () => 1,
    } as unknown as Redis;

    setCustomRateLimitRedisClient(brokenRedis);

    const req = makeReq("10.0.0.99");
    expect(await rateLimitDistributed(req, "fallback-route", 1, 60_000)).toBeNull();
    const blocked = await rateLimitDistributed(req, "fallback-route", 1, 60_000);
    expect(blocked).not.toBeNull();
    expect(blocked!.status).toBe(429);
  });

  it("falls back cleanly when Redis is null", async () => {
    setCustomRateLimitRedisClient(null);

    const req = makeReq("10.0.0.77");
    expect(await rateLimitDistributed(req, "null-redis-route", 1, 60_000)).toBeNull();
    const blocked = await rateLimitDistributed(req, "null-redis-route", 1, 60_000);
    expect(blocked?.status).toBe(429);
  });
});
