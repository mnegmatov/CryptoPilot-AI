import type {
  ExchangePositionSnapshot,
  ExecutionMode,
  ExecutionReadinessStatus,
  ReconciliationDiscrepancy,
  ReconciliationReport,
  SymbolExchangeRules,
} from "./types";

export const BINANCE_TESTNET_BASE_URL = "https://testnet.binance.vision";

/**
 * Resolves the safe execution mode.
 * LIVE execution is intentionally locked at the code level until forward paper
 * and testnet validation pass and a separate audited release enables it.
 */
export function resolveExecutionMode(env: NodeJS.ProcessEnv = process.env): ExecutionMode {
  const requested = (env.EXECUTION_MODE || "paper").trim().toLowerCase();

  if (requested === "live" || requested === "mainnet" || requested === "prod") {
    throw new Error(
      "LIVE_EXECUTION_DISABLED: Live trading is locked until forward paper validation passes and a separate audited release enables live execution."
    );
  }

  if (
    requested === "binance_testnet" &&
    Boolean(env.BINANCE_TESTNET_API_KEY?.trim()) &&
    Boolean(env.BINANCE_TESTNET_API_SECRET?.trim())
  ) {
    return "binance_testnet";
  }

  return "paper";
}

/**
 * Produces a deterministic, idempotent Binance-compatible clientOrderId (<= 36 chars).
 */
export function buildDeterministicClientOrderId(
  botId: string,
  symbol: string,
  candleTimestamp: number,
  side: "BUY" | "SELL"
): string {
  const cleanBot = botId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "bot";
  const cleanSym = symbol.replace(/[^A-Za-z0-9]/g, "").slice(0, 10) || "SYM";
  const tsPart = Math.floor(candleTimestamp / 1000).toString(36);
  const sideChar = side === "BUY" ? "B" : "S";
  return `cp_${cleanBot}_${cleanSym}_${tsPart}_${sideChar}`.slice(0, 36);
}

function decimalsFromStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const s = step.toExponential();
  const [mantissa, expStr] = s.split("e");
  const exp = Number(expStr);
  const mantissaDec = (mantissa.split(".")[1] || "").replace(/0+$/, "").length;
  return Math.max(0, mantissaDec - exp);
}

export function quantizeQuantity(qty: number, rules: SymbolExchangeRules): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (!Number.isFinite(rules.stepSize) || rules.stepSize <= 0) return qty;
  const steps = Math.floor(qty / rules.stepSize + 1e-12);
  const dec = decimalsFromStep(rules.stepSize);
  return Number((steps * rules.stepSize).toFixed(dec));
}

export function quantizePrice(price: number, rules: SymbolExchangeRules): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (!Number.isFinite(rules.tickSize) || rules.tickSize <= 0) return price;
  const ticks = Math.round(price / rules.tickSize);
  const dec = decimalsFromStep(rules.tickSize);
  return Number((ticks * rules.tickSize).toFixed(dec));
}

export function validateOrderNotional(
  qty: number,
  price: number,
  rules: SymbolExchangeRules
): { valid: boolean; reason?: string } {
  if (!Number.isFinite(qty) || qty <= 0) {
    return { valid: false, reason: "Количество должно быть > 0 после округления по stepSize" };
  }
  if (!Number.isFinite(price) || price <= 0) {
    return { valid: false, reason: "Цена должна быть > 0" };
  }
  const notional = qty * price;
  if (notional < rules.minNotional) {
    return {
      valid: false,
      reason: `Номинал ордера $${notional.toFixed(2)} ниже minNotional $${rules.minNotional.toFixed(2)}`,
    };
  }
  return { valid: true };
}

/**
 * Reconciles expected internal bot positions against exchange snapshot.
 * Any discrepancy triggers shouldTriggerEmergencyStop = true.
 */
export function reconcileBrokerPositions(
  expected: Array<{ symbol: string; qty: number; hasStopOrder: boolean }>,
  actual: ExchangePositionSnapshot[],
  qtyTolerancePct = 0.01
): ReconciliationReport {
  const discrepancies: ReconciliationDiscrepancy[] = [];
  const expMap = new Map(expected.map((e) => [e.symbol, e]));
  const actMap = new Map(actual.map((a) => [a.symbol, a]));

  for (const exp of expected) {
    const act = actMap.get(exp.symbol);
    const actQty = act?.qty ?? 0;

    if (exp.qty > 0 && actQty <= 0) {
      discrepancies.push({
        symbol: exp.symbol,
        type: "MISSING_POSITION",
        expectedQty: exp.qty,
        actualQty: actQty,
        detailRu: `Ожидалась позиция ${exp.qty} ${exp.symbol}, но на бирже она отсутствует`,
      });
      continue;
    }

    if (exp.qty > 0 && actQty > 0) {
      const diffPct = Math.abs(exp.qty - actQty) / exp.qty;
      if (diffPct > qtyTolerancePct) {
        discrepancies.push({
          symbol: exp.symbol,
          type: "QTY_MISMATCH",
          expectedQty: exp.qty,
          actualQty: actQty,
          detailRu: `Расхождение объёма ${exp.symbol}: ожидание ${exp.qty}, на бирже ${actQty}`,
        });
      }
      if (exp.hasStopOrder && (act?.openStopOrders ?? 0) === 0) {
        discrepancies.push({
          symbol: exp.symbol,
          type: "MISSING_EXCHANGE_STOP",
          expectedQty: exp.qty,
          actualQty: actQty,
          detailRu: `Позиция ${exp.symbol} не защищена стоп-ордером на стороне биржи`,
        });
      }
    }
  }

  for (const act of actual) {
    const exp = expMap.get(act.symbol);
    if (act.qty > 0 && (!exp || exp.qty <= 0)) {
      discrepancies.push({
        symbol: act.symbol,
        type: "PHANTOM_POSITION",
        expectedQty: exp?.qty ?? 0,
        actualQty: act.qty,
        detailRu: `На бирже найдена неучтённая позиция ${act.qty} ${act.symbol}`,
      });
    }
  }

  return {
    timestamp: Date.now(),
    ok: discrepancies.length === 0,
    discrepancies,
    shouldTriggerEmergencyStop: discrepancies.length > 0,
  };
}

/**
 * Returns safe execution readiness status without ever exposing secrets.
 */
export function getExecutionReadinessStatus(env: NodeJS.ProcessEnv = process.env): ExecutionReadinessStatus {
  const testnetConfigured = Boolean(
    env.BINANCE_TESTNET_API_KEY?.trim() && env.BINANCE_TESTNET_API_SECRET?.trim()
  );
  const requested = (env.EXECUTION_MODE || "paper").trim().toLowerCase();
  const mode: ExecutionMode =
    requested === "binance_testnet" && testnetConfigured ? "binance_testnet" : "paper";

  return {
    mode,
    liveLocked: true,
    testnetConfigured,
    exchangeHost: mode === "binance_testnet" ? BINANCE_TESTNET_BASE_URL : "internal-paper-engine",
    statusLabelRu:
      mode === "binance_testnet"
        ? "Binance Testnet (live заблокирован)"
        : "PAPER ONLY (live заблокирован)",
    checklist: [
      {
        key: "adapter",
        labelRu: "Адаптер Binance Spot Testnet",
        done: true,
        detailRu: "HMAC-SHA256, clientOrderId, STOP_LOSS_LIMIT и сверка позиций готовы",
      },
      {
        key: "testnet_keys",
        labelRu: "Ключи Binance Testnet",
        done: testnetConfigured,
        detailRu: testnetConfigured
          ? "Заданы в окружении"
          : "Добавьте BINANCE_TESTNET_API_KEY и BINANCE_TESTNET_API_SECRET для прогона в Testnet",
      },
      {
        key: "live_lock",
        labelRu: "Защита от случайного Live",
        done: true,
        detailRu: "EXECUTION_MODE=live жёстко заблокирован до подтверждённого OOS/forward edge (PF > 1.3)",
      },
    ],
  };
}
