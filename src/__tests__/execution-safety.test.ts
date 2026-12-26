import { describe, expect, it, vi } from "vitest";
import {
  BINANCE_TESTNET_BASE_URL,
  BinanceTestnetBroker,
  buildDeterministicClientOrderId,
  getExecutionReadinessStatus,
  quantizePrice,
  quantizeQuantity,
  reconcileBrokerPositions,
  resolveExecutionMode,
  validateOrderNotional,
} from "../core/execution";

describe("Execution Safety & Binance Testnet Architecture", () => {
  it("defaults to paper, enables testnet only with keys, and hard-blocks live mode", () => {
    expect(resolveExecutionMode({ NODE_ENV: "test" } as NodeJS.ProcessEnv)).toBe("paper");
    expect(
      resolveExecutionMode({ NODE_ENV: "test", EXECUTION_MODE: "binance_testnet" } as NodeJS.ProcessEnv)
    ).toBe("paper");
    expect(
      resolveExecutionMode({
        NODE_ENV: "test",
        EXECUTION_MODE: "binance_testnet",
        BINANCE_TESTNET_API_KEY: "test_key",
        BINANCE_TESTNET_API_SECRET: "test_secret",
      } as NodeJS.ProcessEnv)
    ).toBe("binance_testnet");

    expect(() =>
      resolveExecutionMode({ NODE_ENV: "test", EXECUTION_MODE: "live" } as NodeJS.ProcessEnv)
    ).toThrow(/LIVE_EXECUTION_DISABLED/);
  });

  it("produces deterministic idempotent Binance-compatible clientOrderIds (<= 36 chars)", () => {
    const id1 = buildDeterministicClientOrderId("ai-pilot", "BTCUSDT", 1_700_000_000_000, "BUY");
    const id2 = buildDeterministicClientOrderId("ai-pilot", "BTCUSDT", 1_700_000_000_000, "BUY");
    const idSell = buildDeterministicClientOrderId("ai-pilot", "BTCUSDT", 1_700_000_000_000, "SELL");

    expect(id1).toBe(id2);
    expect(id1).not.toBe(idSell);
    expect(id1.length).toBeLessThanOrEqual(36);
    expect(id1).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("quantizes quantities/prices to exchange steps and enforces minNotional", () => {
    const btcRules = { symbol: "BTCUSDT", stepSize: 0.0001, tickSize: 0.01, minNotional: 10 };
    expect(quantizeQuantity(0.12349, btcRules)).toBe(0.1234);
    expect(quantizePrice(91234.567, btcRules)).toBe(91234.57);
    expect(validateOrderNotional(0.0001, 50_000, btcRules).valid).toBe(false); // $5 < $10
    expect(validateOrderNotional(0.001, 50_000, btcRules).valid).toBe(true); // $50 >= $10
  });

  it("flags phantom, missing, mismatched, and unprotected positions during reconciliation", () => {
    const report = reconcileBrokerPositions(
      [
        { symbol: "BTCUSDT", qty: 0.1, hasStopOrder: true },
        { symbol: "ETHUSDT", qty: 1.0, hasStopOrder: true },
        { symbol: "SOLUSDT", qty: 5.0, hasStopOrder: true },
      ],
      [
        { symbol: "BTCUSDT", qty: 0.1, openStopOrders: 0 }, // missing stop
        { symbol: "ETHUSDT", qty: 0.5, openStopOrders: 1 }, // qty mismatch
        // SOLUSDT missing
        { symbol: "AVAXUSDT", qty: 2.0, openStopOrders: 0 }, // phantom
      ]
    );

    expect(report.ok).toBe(false);
    expect(report.shouldTriggerEmergencyStop).toBe(true);
    const types = new Set(report.discrepancies.map((d) => d.type));
    expect(types.has("MISSING_EXCHANGE_STOP")).toBe(true);
    expect(types.has("QTY_MISMATCH")).toBe(true);
    expect(types.has("MISSING_POSITION")).toBe(true);
    expect(types.has("PHANTOM_POSITION")).toBe(true);
  });

  it("refuses any non-testnet host in BinanceTestnetBroker and signs requests properly", async () => {
    expect(
      () =>
        new BinanceTestnetBroker({
          apiKey: "k",
          apiSecret: "s",
          baseUrl: "https://api.binance.com",
        })
    ).toThrow(/TESTNET_HOST_REQUIRED/);

    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      expect(u.startsWith(`${BINANCE_TESTNET_BASE_URL}/api/v3/order?`)).toBe(true);
      expect(u).toContain("signature=");
      expect(u).toContain("newClientOrderId=cp_test_1");
      expect((init?.headers as Record<string, string>)["X-MBX-APIKEY"]).toBe("demo_key");
      return new Response(
        JSON.stringify({
          orderId: 42,
          clientOrderId: "cp_test_1",
          status: "FILLED",
          executedQty: "0.01",
          cummulativeQuoteQty: "900.00",
          transactTime: 1_700_000_000_000,
        }),
        { status: 200 }
      );
    });

    const broker = new BinanceTestnetBroker({
      apiKey: "demo_key",
      apiSecret: "demo_secret",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    const receipt = await broker.placeMarketOrder(
      {
        botId: "ai-pilot",
        symbol: "BTCUSDT",
        side: "BUY",
        quantity: 0.01009,
        referencePrice: 90_000,
        candleTimestamp: 1_700_000_000_000,
        clientOrderId: "cp_test_1",
      },
      { symbol: "BTCUSDT", stepSize: 0.0001, tickSize: 0.01, minNotional: 10 }
    );

    expect(receipt.mode).toBe("binance_testnet");
    expect(receipt.status).toBe("FILLED");
    expect(receipt.avgPrice).toBeCloseTo(90_000, 2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("never leaks secrets in readiness status", () => {
    const status = getExecutionReadinessStatus({
      NODE_ENV: "test",
      EXECUTION_MODE: "paper",
      BINANCE_TESTNET_API_KEY: "super-secret-key",
      BINANCE_TESTNET_API_SECRET: "super-secret-val",
    } as NodeJS.ProcessEnv);
    expect(status.liveLocked).toBe(true);
    expect(status.testnetConfigured).toBe(true);
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain("super-secret-key");
    expect(serialized).not.toContain("super-secret-val");
  });
});
