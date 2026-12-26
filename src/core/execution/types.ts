export type ExecutionMode = "paper" | "binance_testnet";

export interface SymbolExchangeRules {
  symbol: string;
  stepSize: number;
  tickSize: number;
  minNotional: number;
}

export interface OrderIntent {
  botId: string;
  symbol: string;
  side: "BUY" | "SELL";
  quantity: number;
  referencePrice: number;
  candleTimestamp: number;
  clientOrderId: string;
}

export interface StopOrderIntent {
  botId: string;
  symbol: string;
  side: "BUY" | "SELL";
  quantity: number;
  stopPrice: number;
  limitPrice: number;
  candleTimestamp: number;
  clientOrderId: string;
}

export interface ExecutionReceipt {
  mode: ExecutionMode;
  orderId: string;
  clientOrderId: string;
  symbol: string;
  side: "BUY" | "SELL";
  status: "FILLED" | "NEW" | "REJECTED";
  executedQty: number;
  avgPrice: number;
  timestamp: number;
  raw?: unknown;
}

export interface ExchangeBalance {
  asset: string;
  free: number;
  locked: number;
}

export interface ExchangePositionSnapshot {
  symbol: string;
  qty: number;
  openStopOrders: number;
}

export interface ReconciliationDiscrepancy {
  symbol: string;
  type: "PHANTOM_POSITION" | "MISSING_POSITION" | "QTY_MISMATCH" | "MISSING_EXCHANGE_STOP";
  expectedQty: number;
  actualQty: number;
  detailRu: string;
}

export interface ReconciliationReport {
  timestamp: number;
  ok: boolean;
  discrepancies: ReconciliationDiscrepancy[];
  shouldTriggerEmergencyStop: boolean;
}

export interface ExecutionReadinessStatus {
  mode: ExecutionMode;
  liveLocked: boolean;
  testnetConfigured: boolean;
  exchangeHost: string;
  statusLabelRu: string;
  checklist: Array<{
    key: string;
    labelRu: string;
    done: boolean;
    detailRu: string;
  }>;
}

export interface ExecutionBroker {
  readonly mode: ExecutionMode;
  placeMarketOrder(intent: OrderIntent, rules: SymbolExchangeRules): Promise<ExecutionReceipt>;
  placeProtectiveStop(intent: StopOrderIntent, rules: SymbolExchangeRules): Promise<ExecutionReceipt>;
  fetchBalances(): Promise<ExchangeBalance[]>;
  fetchOpenPositions(trackedSymbols: string[]): Promise<ExchangePositionSnapshot[]>;
}
