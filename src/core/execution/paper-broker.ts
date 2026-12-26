import { quantizePrice, quantizeQuantity, validateOrderNotional } from "./safety";
import type {
  ExchangeBalance,
  ExchangePositionSnapshot,
  ExecutionBroker,
  ExecutionReceipt,
  OrderIntent,
  StopOrderIntent,
  SymbolExchangeRules,
} from "./types";

/**
 * Safe in-memory paper broker implementing ExecutionBroker for dry-run validation.
 */
export class PaperExecutionBroker implements ExecutionBroker {
  readonly mode = "paper" as const;

  async placeMarketOrder(intent: OrderIntent, rules: SymbolExchangeRules): Promise<ExecutionReceipt> {
    const qty = quantizeQuantity(intent.quantity, rules);
    const price = quantizePrice(intent.referencePrice, rules);
    const check = validateOrderNotional(qty, price, rules);
    if (!check.valid) {
      return {
        mode: this.mode,
        orderId: `paper_rej_${intent.clientOrderId}`,
        clientOrderId: intent.clientOrderId,
        symbol: intent.symbol,
        side: intent.side,
        status: "REJECTED",
        executedQty: 0,
        avgPrice: 0,
        timestamp: Date.now(),
        raw: { reason: check.reason },
      };
    }

    return {
      mode: this.mode,
      orderId: `paper_${intent.clientOrderId}`,
      clientOrderId: intent.clientOrderId,
      symbol: intent.symbol,
      side: intent.side,
      status: "FILLED",
      executedQty: qty,
      avgPrice: price,
      timestamp: Date.now(),
    };
  }

  async placeProtectiveStop(intent: StopOrderIntent, rules: SymbolExchangeRules): Promise<ExecutionReceipt> {
    const qty = quantizeQuantity(intent.quantity, rules);
    const stopPrice = quantizePrice(intent.stopPrice, rules);
    const check = validateOrderNotional(qty, stopPrice, rules);
    if (!check.valid) {
      return {
        mode: this.mode,
        orderId: `paper_stop_rej_${intent.clientOrderId}`,
        clientOrderId: intent.clientOrderId,
        symbol: intent.symbol,
        side: intent.side,
        status: "REJECTED",
        executedQty: 0,
        avgPrice: 0,
        timestamp: Date.now(),
        raw: { reason: check.reason },
      };
    }

    return {
      mode: this.mode,
      orderId: `paper_stop_${intent.clientOrderId}`,
      clientOrderId: intent.clientOrderId,
      symbol: intent.symbol,
      side: intent.side,
      status: "NEW",
      executedQty: 0,
      avgPrice: stopPrice,
      timestamp: Date.now(),
    };
  }

  async fetchBalances(): Promise<ExchangeBalance[]> {
    return [];
  }

  async fetchOpenPositions(): Promise<ExchangePositionSnapshot[]> {
    return [];
  }
}
