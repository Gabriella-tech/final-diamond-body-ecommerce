// ============================================================================
// Diamond Body — API Client (Production Hardened)
// ============================================================================

// API paths already start with /api/v1, so API_BASE is an origin only.
// - Production (Cloudflare): the API is served by the same Worker as the site,
//   so the base is "" (same origin).
// - Development: the Express server on localhost:5000.
// - VITE_API_URL overrides both (e.g. https://api.example.com).
const viteEnv = (typeof import.meta !== "undefined" && (import.meta as any).env) || {};
export const API_BASE: string =
  viteEnv.VITE_API_URL ?? (viteEnv.DEV ? "http://localhost:5000" : "");

console.log("[API] Using backend:", API_BASE || window.location.origin);

type ApiResponse<T = unknown> = {
  success: boolean;
  message: string;
  data: T;
  meta?: Record<string, unknown>;
};

class ApiError extends Error {
  status: number;
  details?: unknown;
  isNetworkError: boolean;
  constructor(status: number, message: string, details?: unknown, isNetworkError = false) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
    this.isNetworkError = isNetworkError;
  }
}

// ---------- token storage ----------

let accessToken: string | null = localStorage.getItem("db_access_token");
let refreshToken: string | null = localStorage.getItem("db_refresh_token");

export function setTokens(access: string, refresh: string) {
  accessToken = access;
  refreshToken = refresh;
  localStorage.setItem("db_access_token", access);
  localStorage.setItem("db_refresh_token", refresh);
}

export function clearTokens() {
  accessToken = null;
  refreshToken = null;
  localStorage.removeItem("db_access_token");
  localStorage.removeItem("db_refresh_token");
}

export function getAccessToken() { return accessToken; }

// ---------- public fetch ----------

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {},
  _retry = true
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    ...(options.headers as Record<string, string> ?? {}),
  };
  if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;

  const fullUrl = `${API_BASE}${path}`;

  let res: Response;
  try {
    res = await fetch(fullUrl, { ...options, headers });
  } catch (_networkErr) {
    throw new ApiError(0, `Cannot reach server at ${API_BASE}`, undefined, true);
  }

  if (res.status === 401 && _retry && refreshToken) {
    try {
      const refRes = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (refRes.ok) {
        const refJson: ApiResponse<{ accessToken: string; refreshToken: string }> = await refRes.json();
        setTokens(refJson.data.accessToken, refJson.data.refreshToken);
        headers["Authorization"] = `Bearer ${accessToken}`;
        res = await fetch(fullUrl, { ...options, headers });
      } else {
        clearTokens();
        throw new ApiError(401, "Session expired. Please log in again.", undefined, false);
      }
    } catch { 
      clearTokens();
      throw new ApiError(401, "Session expired. Please log in again.", undefined, false);
    }
  }

  let json: ApiResponse<T>;
  try {
    json = await res.json();
  } catch {
    throw new ApiError(res.status, "Invalid response from server.", undefined, false);
  }

  if (!json.success) {
    if (res.status === 401) {
      clearTokens();
    }
    throw new ApiError(res.status, json.message || "Request failed", (json as any).details, false);
  }

  return json.data;
}

export async function apiUpload<T = unknown>(
  path: string,
  formData: FormData,
  extraHeaders: Record<string, string> = {}
): Promise<T> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method: "POST", headers, body: formData });
  } catch {
    throw new ApiError(0, "Cannot reach server.", undefined, true);
  }

  const json: ApiResponse<T> = await res.json();
  if (!json.success) throw new ApiError(res.status, json.message, (json as any).details, false);
  return json.data;
}

// Use the refresh token to get a new access token. False if the session is over.
async function refreshSession(): Promise<boolean> {
  if (!refreshToken) return false;
  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) return false;
    const json: ApiResponse<{ accessToken: string; refreshToken: string }> = await res.json();
    setTokens(json.data.accessToken, json.data.refreshToken);
    return true;
  } catch {
    return false;
  }
}

/**
 * Download a file that needs the user's login (e.g. a payment proof), as a
 * Blob. <img src> can't send the Authorization header, so callers turn the
 * Blob into an object URL with URL.createObjectURL.
 */
export async function fetchProtectedFile(path: string): Promise<Blob> {
  const get = () =>
    fetch(`${API_BASE}${path}`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      cache: "no-store",
    });

  let res: Response;
  try {
    res = await get();
    if (res.status === 401 && (await refreshSession())) res = await get();
  } catch {
    throw new ApiError(0, "Cannot reach server.", undefined, true);
  }
  if (!res.ok) {
    const message = res.status === 404 ? "This file isn't available to you." : "Couldn't load the file.";
    throw new ApiError(res.status, message, undefined, false);
  }
  return res.blob();
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path),
  post: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: "PATCH", body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: "PUT", body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => apiFetch<T>(path, { method: "DELETE" }),
  upload: <T>(path: string, fd: FormData, headers?: Record<string, string>) => apiUpload<T>(path, fd, headers),
};