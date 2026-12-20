const ADMIN_KEY_STORAGE_KEY = "cryptopilot_admin_key";

function buildHeaders(initHeaders: HeadersInit | undefined, key: string | null): Headers {
  const headers = new Headers(initHeaders);
  if (key && !headers.has("x-admin-secret") && !headers.has("authorization")) {
    headers.set("x-admin-secret", key);
  }
  return headers;
}

/**
 * Client fetch wrapper for state-changing bot endpoints protected by verifyAdminAuthorization.
 * Stores the key only in sessionStorage for the current browser tab.
 */
export async function adminFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const canUseBrowserStorage = typeof window !== "undefined";
  const storedKey = canUseBrowserStorage
    ? window.sessionStorage.getItem(ADMIN_KEY_STORAGE_KEY)
    : null;

  const response = await fetch(input, {
    ...init,
    headers: buildHeaders(init.headers, storedKey),
  });

  if (response.status !== 401 || !canUseBrowserStorage) {
    return response;
  }

  const entered = window.prompt(
    "Требуется ключ администратора (ADMIN_API_SECRET или CRON_SECRET):"
  );
  const trimmed = entered?.trim() ?? "";
  if (!trimmed) {
    return response;
  }

  window.sessionStorage.setItem(ADMIN_KEY_STORAGE_KEY, trimmed);

  const retryResponse = await fetch(input, {
    ...init,
    headers: buildHeaders(init.headers, trimmed),
  });

  if (retryResponse.status === 401) {
    window.sessionStorage.removeItem(ADMIN_KEY_STORAGE_KEY);
  }

  return retryResponse;
}
