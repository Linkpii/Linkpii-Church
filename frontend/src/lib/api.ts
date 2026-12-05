// In production the website is served by the same server as the API, so the
// API lives at the same address and requests are relative ("/api/..."). While
// developing (`next dev` on :3000) the API runs separately on :4000. Setting
// NEXT_PUBLIC_API_URL (also to an empty string) overrides either default.
export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? (process.env.NODE_ENV === "production" ? "" : "http://localhost:4000");

const TOKEN_KEY = "gracetrack_token";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* localStorage unavailable — the session just won't persist across reloads */
  }
}

export class ApiError extends Error {
  status: number;
  // The parsed JSON body of a non-2xx response, when there was one — e.g.
  // `{ ok: false, reason: "out_of_range" }` from the on-premises checks.
  // Callers that need a specific `reason` code (not just a message) read
  // it from here rather than every route needing its own bespoke error
  // shape reachable through `.message`.
  data: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function apiFetch<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(opts.headers);
  if (!(opts.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_URL}${path}`, { ...opts, headers });
  const contentType = res.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data as T;
}

export const api = {
  get: <T,>(path: string) => apiFetch<T>(path),
  // `opts` lets a caller add things like an AbortSignal (used to give up on a
  // request that hangs on a weak connection — see lib/offlineQueue.ts).
  post: <T,>(path: string, body?: unknown, opts?: RequestInit) =>
    apiFetch<T>(path, { ...opts, method: "POST", body: body !== undefined ? JSON.stringify(body) : undefined }),
  patch: <T,>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  delete: <T,>(path: string) => apiFetch<T>(path, { method: "DELETE" }),
};

// CSV export needs an auth header, so a plain <a href> download link won't
// work cross-origin — fetch it as a blob and trigger the download ourselves.
export async function downloadCsv(path: string, filename: string) {
  const token = getToken();
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_URL}${path}`, { headers });
  if (!res.ok) throw new ApiError("Couldn't download the CSV.", res.status);

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
