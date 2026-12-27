import { logWarn } from "./logger";

export interface TelegramSendResult {
  sent: boolean;
  skipped?: boolean;
  error?: string;
}

export interface BotCycleAlertPayload {
  opened?: string[];
  closed?: string[];
  alerts?: string[];
}

export function isTelegramConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.TELEGRAM_BOT_TOKEN?.trim() && env.TELEGRAM_CHAT_ID?.trim());
}

/**
 * Formats a compact Russian summary of cycle events for Telegram.
 * Returns null when there is nothing worth notifying about.
 */
export function formatBotCycleAlert({ opened = [], closed = [], alerts = [] }: BotCycleAlertPayload): string | null {
  const lines: string[] = [];
  if (opened.length > 0) {
    lines.push("Открыто:");
    for (const item of opened) lines.push(`• ${item}`);
  }
  if (closed.length > 0) {
    lines.push("Закрыто:");
    for (const item of closed) lines.push(`• ${item}`);
  }
  if (alerts.length > 0) {
    lines.push("Сигналы и риски:");
    for (const item of alerts) lines.push(`• ${item}`);
  }
  if (lines.length === 0) return null;
  return ["CryptoPilot AI · События цикла", ...lines].join("\n");
}

/**
 * Non-fatal Telegram Bot API sender. Never throws; logs warnings on failures
 * and silently skips when TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is absent.
 */
export async function sendTelegramAlert(
  text: string,
  opts: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<TelegramSendResult> {
  const env = opts.env ?? process.env;
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) {
    return { sent: false, skipped: true };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 5000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => `HTTP ${res.status}`);
      const error = `HTTP ${res.status}: ${errorText.slice(0, 200)}`;
      logWarn("telegram.send_failed", { status: res.status, error });
      return { sent: false, error };
    }

    return { sent: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logWarn("telegram.send_failed", { error });
    return { sent: false, error };
  } finally {
    clearTimeout(timer);
  }
}
