/** Small fetch wrapper. Throws ApiError with the server's short message so pages can show it as-is. */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ---------- signal state (offline = view only) ----------
export const NO_SIGNAL = "No signal. You can only view data now.";
let offline = typeof navigator !== "undefined" ? !navigator.onLine : false;
const listeners = new Set<(v: boolean) => void>();
export function isOffline() { return offline; }
export function setOffline(v: boolean) {
  if (v === offline) return;
  offline = v;
  listeners.forEach((l) => l(v));
}
export function onOfflineChange(l: (v: boolean) => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => setOffline(false));
  window.addEventListener("offline", () => setOffline(true));
}

/** Removes the saved copies of data on this device (call on log out). */
export async function clearOfflineData() {
  try { await caches.delete("toothful-api"); } catch { /* no cache storage */ }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  if (method !== "GET" && (offline || (typeof navigator !== "undefined" && !navigator.onLine))) {
    throw new ApiError(0, NO_SIGNAL);
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined || isForm ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    setOffline(true);
    throw new ApiError(0, NO_SIGNAL);
  }
  // The service worker marks answers that come from the saved copy.
  setOffline(res.headers.get("X-Toothful-Offline") === "1");
  if (res.status === 401 && !path.startsWith("/auth/")) {
    window.dispatchEvent(new Event("toothful:logged-out"));
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body ?? {}),
  del: <T>(path: string) => request<T>("DELETE", path),
  upload: <T>(path: string, form: FormData) => request<T>("POST", path, form),
};
