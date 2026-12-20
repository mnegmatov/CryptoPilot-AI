type LogLevel = "info" | "warn" | "error";

const REDACTED_KEYS = /secret|token|authorization|password|signature|key/i;

function sanitize(value: unknown, depth: number = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitize(item, depth + 1));
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      output[key] = REDACTED_KEYS.test(key) ? "[redacted]" : sanitize(nested, depth + 1);
    }
    return output;
  }
  return String(value);
}

function emit(level: LogLevel, event: string, fields: Record<string, unknown>): void {
  const payload = {
    level,
    event,
    timestamp: new Date().toISOString(),
    ...(sanitize(fields) as Record<string, unknown>),
  };
  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function logInfo(event: string, fields: Record<string, unknown> = {}): void {
  emit("info", event, fields);
}

export function logWarn(event: string, fields: Record<string, unknown> = {}): void {
  emit("warn", event, fields);
}

export function logError(event: string, fields: Record<string, unknown> = {}): void {
  emit("error", event, fields);
}

export function getRequestId(request: { headers: { get(name: string): string | null } }): string {
  const header = request.headers.get("x-request-id");
  if (header && header.length > 0 && header.length <= 128) {
    return header;
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
