var _a, _b;
const API_BASE = ((_a = import.meta.env) === null || _a === void 0 ? void 0 : _a.VITE_API_URL) ||
    ((_b = import.meta.env) === null || _b === void 0 ? void 0 : _b.VITE_API_BASE) ||
    "https://aquilabackend2.azurewebsites.net";
export async function http(path, opts = {}) {
    const token = localStorage.getItem("token") || "";
    const headers = new Headers(opts.headers || {});
    headers.set("Accept", "application/json");
    if (token)
        headers.set("Authorization", `Bearer ${token}`);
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
export async function httpJson(path, opts = {}) {
    const res = await http(path, opts);
    return res.json();
}
