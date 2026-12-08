import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { GET as getCandles } from "@/app/api/candles/route";
import { POST as postBacktest } from "@/app/api/backtest/route";
import { rateLimit } from "@/core/http/rate-limit";

function makeRequest(url: string, init?: RequestInit): NextRequest {
  return new NextRequest(url, init as any);
}

describe("API hardening", () => {
  it("rejects unsupported candle timeframes before touching the market feed", async () => {
    const response = await getCandles(
      makeRequest("http://localhost/api/candles?symbol=BTCUSDT&timeframe=7m")
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.success).toBe(false);
    expect(body.code).toBe("INVALID_PARAMETER");
  });

  it("rejects malformed candle symbols", async () => {
    const response = await getCandles(
      makeRequest("http://localhost/api/candles?symbol=../../etc/passwd")
    );
    expect(response.status).toBe(400);
  });

  it("rejects a backtest request whose body is not valid JSON", async () => {
    const response = await postBacktest(
      makeRequest("http://localhost/api/backtest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      })
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.code).toBe("INVALID_PAYLOAD");
  });

  it("rejects out-of-range backtest parameters instead of silently coercing them", async () => {
    const response = await postBacktest(
      makeRequest("http://localhost/api/backtest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ initialBalance: -5000 }),
      })
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain("initialBalance");
  });

  it("returns 429 with Retry-After once the per-route window is exhausted", () => {
    const request = makeRequest("http://localhost/api/test", {
      headers: { "x-forwarded-for": "203.0.113.42" },
    });

    const results = [];
    for (let i = 0; i < 4; i += 1) {
      results.push(rateLimit(request, "unit-test-route", 3, 60_000));
    }

    expect(results[0]).toBeNull();
    expect(results[1]).toBeNull();
    expect(results[2]).toBeNull();
    expect(results[3]).not.toBeNull();
    expect(results[3]?.status).toBe(429);
    expect(Number(results[3]?.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("keeps separate buckets per client address", () => {
    const a = makeRequest("http://localhost/api/test", {
      headers: { "x-forwarded-for": "198.51.100.7" },
    });
    const b = makeRequest("http://localhost/api/test", {
      headers: { "x-forwarded-for": "198.51.100.8" },
    });

    expect(rateLimit(a, "unit-test-route-2", 1, 60_000)).toBeNull();
    expect(rateLimit(a, "unit-test-route-2", 1, 60_000)).not.toBeNull();
    expect(rateLimit(b, "unit-test-route-2", 1, 60_000)).toBeNull();
  });
});
