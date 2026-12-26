import crypto from "crypto";
import {
  BINANCE_TESTNET_BASE_URL,
  quantizePrice,
  quantizeQuantity,
  validateOrderNotional,
} from "./safety";
import type {
  ExchangeBalance,
  ExchangePositionSnapshot,
  ExecutionBroker,
  ExecutionReceipt,
  OrderIntent,
  StopOrderIntent,
  SymbolExchangeRules,
} from "./types";

export interface BinanceTestnetBrokerOptions {
  apiKey: string;
  apiSecret: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Binance Spot Testnet execution adapter.
 * Strictly refuses any baseUrl other than https://testnet.binance.vision so
 * mainnet live orders can never be sent accidentally.
 */
export class BinanceTestnetBroker implements ExecutionBroker {
  readonly mode = "binance_testnet" as const;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BinanceTestnetBrokerOptions) {
    const url = (options.baseUrl ?? BINANCE_TESTNET_BASE_URL).replace(/\/+$/, "");
    if (url !== BINANCE_TESTNET_BASE_URL) {
      throw new Error(
        `TESTNET_HOST_REQUIRED: BinanceTestnetBroker only allows ${BINANCE_TESTNET_BASE_URL}, received ${url}`
      );
    }
    if (!options.apiKey?.trim() || !options.apiSecret?.trim()) {
      throw new Error("BINANCE_TESTNET_KEYS_REQUIRED: API key and secret are required");
    }
    this.apiKey = options.apiKey.trim();
    this.apiSecret = options.apiSecret.trim();
    this.baseUrl = url;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private sign(query: string): string {
    return crypto.createHmac("sha256", this.apiSecret).update(query).digest("hex");
  }

  private async signedRequest<T>(
    method: "GET" | "POST",
    endpoint: string,
    params: Record<string, string | number>
  ): Promise<T> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      qs.set(k, String(v));
    }
    qs.set("recvWindow", "5000");
    qs.set("timestamp", String(Date.now()));
    const rawQuery = qs.toString();
    const signature = this.sign(rawQuery);
    const fullUrl = `${this.baseUrl}${endpoint}?${rawQuery}&signature=${signature}`;

    const res = await this.fetchImpl(fullUrl, {
      method,
      headers: {
        "X-MBX-APIKEY": this.apiKey,
        "Content-Type": "application/x-www-form-urlencoded",
      },
    });
    const payload = await res.json();
    if (!res.ok) {
      throw new Error(`Binance Testnet ${endpoint} failed (${res.status}): ${JSON.stringify(payload)}`);
    }
    return payload as T;
  }

  async placeMarketOrder(intent: OrderIntent, rules: SymbolExchangeRules): Promise<ExecutionReceipt> {
    const qty = quantizeQuantity(intent.quantity, rules);
    const check = validateOrderNotional(qty, intent.referencePrice, rules);
    if (!check.valid) {
      throw new Error(`ORDER_VALIDATION_FAILED: ${check.reason}`);
    }

    const res = await this.signedRequest<any>("POST", "/api/v3/order", {
      symbol: intent.symbol,
      side: intent.side,
      type: "MARKET",
      quantity: qty,
      newClientOrderId: intent.clientOrderId,
    });

    const executedQty = Number(res.executedQty ?? qty);
    const cumQuote = Number(res.cummulativeQuoteQty ?? 0);
    const avgPrice = executedQty > 0 && cumQuote > 0 ? cumQuote / executedQty : intent.referencePrice;

    return {
      mode: this.mode,
      orderId: String(res.orderId ?? intent.clientOrderId),
      clientOrderId: String(res.clientOrderId ?? intent.clientOrderId),
      symbol: intent.symbol,
      side: intent.side,
      status: res.status === "FILLED" ? "FILLED" : res.status === "REJECTED" ? "REJECTED" : "NEW",
      executedQty,
      avgPrice,
      timestamp: Number(res.transactTime ?? Date.now()),
      raw: res,
    };
  }

  async placeProtectiveStop(intent: StopOrderIntent, rules: SymbolExchangeRules): Promise<ExecutionReceipt> {
    const qty = quantizeQuantity(intent.quantity, rules);
    const stopPrice = quantizePrice(intent.stopPrice, rules);
    const limitPrice = quantizePrice(intent.limitPrice, rules);
    const check = validateOrderNotional(qty, stopPrice, rules);
    if (!check.valid) {
      throw new Error(`STOP_VALIDATION_FAILED: ${check.reason}`);
    }

    const res = await this.signedRequest<any>("POST", "/api/v3/order", {
      symbol: intent.symbol,
      side: intent.side,
      type: "STOP_LOSS_LIMIT",
      timeInForce: "GTC",
      quantity: qty,
      stopPrice,
      price: limitPrice,
      newClientOrderId: intent.clientOrderId,
    });

    return {
      mode: this.mode,
      orderId: String(res.orderId ?? intent.clientOrderId),
      clientOrderId: String(res.clientOrderId ?? intent.clientOrderId),
      symbol: intent.symbol,
      side: intent.side,
      status: res.status === "REJECTED" ? "REJECTED" : "NEW",
      executedQty: Number(res.executedQty ?? 0),
      avgPrice: stopPrice,
      timestamp: Number(res.transactTime ?? Date.now()),
      raw: res,
    };
  }

  async fetchBalances(): Promise<ExchangeBalance[]> {
    const res = await this.signedRequest<{ balances?: Array<{ asset: string; free: string; locked: string }> }>(
      "GET",
      "/api/v3/account",
      {}
    );
    return (res.balances ?? [])
      .map((b) => ({ asset: b.asset, free: Number(b.free), locked: Number(b.locked) }))
      .filter((b) => b.free > 0 || b.locked > 0);
  }

  async fetchOpenPositions(trackedSymbols: string[]): Promise<ExchangePositionSnapshot[]> {
    const [balances, openOrders] = await Promise.all([
      this.fetchBalances(),
      this.signedRequest<Array<{ symbol: string; type: string }>>("GET", "/api/v3/openOrders", {}),
    ]);
    const balMap = new Map(balances.map((b) => [b.asset, b.free + b.locked]));

    return trackedSymbols.map((symbol) => {
      const baseAsset = symbol.endsWith("USDT") ? symbol.slice(0, -4) : symbol;
      const qty = balMap.get(baseAsset) ?? 0;
      const openStopOrders = openOrders.filter(
        (o) => o.symbol === symbol && (o.type === "STOP_LOSS" || o.type === "STOP_LOSS_LIMIT")
      ).length;
      return { symbol, qty, openStopOrders };
    });
  }
}
