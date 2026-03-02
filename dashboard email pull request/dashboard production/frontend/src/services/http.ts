const API_BASE =
  (import.meta as any).env?.VITE_API_URL ||
  (import.meta as any).env?.VITE_API_BASE ||
  "https://aquilabackend2.azurewebsites.net";

export async function http(path: string, opts: RequestInit = {}) {
  const token = localStorage.getItem("token") || "";
  const headers = new Headers(opts.headers || {});
  headers.set("Accept", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });

  if (res.status === 401) {
    // token missing/expired/invalid → clear and send user to login
    localStorage.removeItem("token");
    // optional: preserve where the user was
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `/login?next=${next}`;
    throw new Error("Unauthorized");
  }

  if (!res.ok) {
    // surface server error text for easier debugging
    const text = await res.text().catch(() => "");
    throw new Error(text || `HTTP ${res.status}`);
  }

  return res;
}

export async function httpJson<T>(path: string, opts: RequestInit = {}) {
  const res = await http(path, opts);
  return res.json() as Promise<T>;
}
