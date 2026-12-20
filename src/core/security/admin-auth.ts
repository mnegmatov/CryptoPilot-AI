import crypto from "crypto";
import { NextRequest } from "next/server";

export interface AdminAuthResult {
  authorized: boolean;
  reason?: string;
  method?: "admin_secret" | "cron_secret" | "dev_bypass";
}

function safeCompare(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function extractToken(request: NextRequest): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  const adminHeader = request.headers.get("x-admin-secret");
  if (adminHeader) {
    const token = adminHeader.trim();
    if (token) return token;
  }

  return null;
}

/**
 * Authorizes state-changing bot/paper API operations.
 *
 * Security invariants:
 * - Never accepts secrets in URL query parameters.
 * - Uses constant-time comparison for both ADMIN_API_SECRET and CRON_SECRET.
 * - In production/Vercel, unauthenticated requests are always denied.
 * - In local development/test with neither secret configured, allows dev bypass.
 * - Never echoes or logs secret values.
 */
export function verifyAdminAuthorization(request: NextRequest): AdminAuthResult {
  const adminSecret = process.env.ADMIN_API_SECRET;
  const cronSecret = process.env.CRON_SECRET;
  const isProd = process.env.NODE_ENV === "production" || process.env.VERCEL === "1";

  const token = extractToken(request);
  if (token) {
    if (adminSecret && safeCompare(token, adminSecret)) {
      return { authorized: true, method: "admin_secret" };
    }
    if (cronSecret && safeCompare(token, cronSecret)) {
      return { authorized: true, method: "cron_secret" };
    }
  }

  if (!isProd && !adminSecret && !cronSecret) {
    return { authorized: true, method: "dev_bypass" };
  }

  return {
    authorized: false,
    reason: "Unauthorized: Admin secret required for state-changing bot operations",
  };
}
