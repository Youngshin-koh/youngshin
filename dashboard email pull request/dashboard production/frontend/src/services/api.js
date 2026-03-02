/* =======================================================================
   EMEA Finance Dashboard — api.js (RUNTIME)
   - This project executes api.js in the browser (not api.ts).
   - Backend auth is "Bearer-free" and expects:
       1) X-User-Email header  OR
       2) user_email cookie
   - We attach X-User-Email automatically to EVERY request.
   ======================================================================= */

import axios from "axios";

/* -----------------------------------------------------------------------
   Base URL
   - LOCAL DEV: force localhost:8000
   - Later you can switch back to env-based values.
   ----------------------------------------------------------------------- */
 export const API_BASE =
  (import.meta.env?.VITE_API_BASE) ||
  (import.meta.env?.VITE_API_URL) ||
  "https://aquilabackend2.azurewebsites.net";

 export const API_URL =
  (import.meta.env?.VITE_API_URL) ||
  (import.meta.env?.VITE_API_BASE) ||
  "https://aquilabackend2.azurewebsites.net";

/* -----------------------------------------------------------------------
   Auth helper (X-User-Email)
   ----------------------------------------------------------------------- */
function getCurrentUserEmail() {
  const email =
    localStorage.getItem("user_email") ||
    localStorage.getItem("email") ||
    "";
  return (email || "").trim();
}

function buildAuthHeaders(extra) {
  const h = { ...(extra || {}) };
  const email = getCurrentUserEmail();
  if (email) h["X-User-Email"] = email;
  return h;
}

/** fetch wrapper that always includes credentials + X-User-Email */
async function authFetch(url, options) {
  const opt = options || {};
  const headers = buildAuthHeaders(opt.headers || {});
  return fetch(url, {
    ...opt,
    headers,
    credentials: "include",
  });
}

/* -----------------------------------------------------------------------
   Axios instance (also attaches X-User-Email)
   ----------------------------------------------------------------------- */
const api = axios.create({
  baseURL: API_BASE,
  timeout: 60_000,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const email = getCurrentUserEmail();
  if (email) {
    config.headers = config.headers || {};
    config.headers["X-User-Email"] = email;
  }
  return config;
});

// Kept for compatibility — we DO NOT use Bearer anymore.
export function authHeaders(_token) {
  return {};
}

/* -----------------------------------------------------------------------
   Auth endpoints
   ----------------------------------------------------------------------- */
export async function login(email, password) {
  const { data } = await api.post("/auth/login", { email, password });
  return data;
}

export async function getUserProfile() {
  const res = await authFetch(`${API_URL}/auth/me`, { method: "GET" });
  if (!res.ok) throw new Error("me_failed");
  return await res.json();
}

export async function logout() {
  try {
    await authFetch(`${API_URL}/auth/logout`, { method: "POST" });
  } catch {}
}

/* -----------------------------------------------------------------------
   Overview
   ----------------------------------------------------------------------- */
export async function getOverviewCombined(_token, period) {
  const qs = new URLSearchParams();
  if (period) qs.set("period", period);
  const res = await authFetch(
    `${API_URL}/overview/combined?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) throw new Error("fetch_overview_failed");
  return await res.json();
}

export async function getOverviewDashboard(_token, period) {
  const qs = new URLSearchParams();
  if (period) qs.set("period", period);
  const res = await authFetch(
    `${API_URL}/overview/dashboard?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) throw new Error("fetch_overview_dashboard_failed");
  return await res.json();
}

/* -----------------------------------------------------------------------
   Respond
   ----------------------------------------------------------------------- */
export async function getRespondMeta(_token, period) {
  const qs = new URLSearchParams();
  if (period) qs.set("period", period);
  const res = await authFetch(
    `${API_URL}/respond/meta?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) throw new Error("fetch_respond_meta_failed");
  return await res.json();
}

export async function getRespondIssues(_token, filters) {
  const qs = new URLSearchParams();

  const entities = filters?.entities || filters?.entity || [];
  const checkTypes = filters?.checkTypes || filters?.check_type || [];
  const statuses = filters?.statuses || filters?.status || [];
  const withWhom = filters?.withWhom || filters?.with_whom || [];

  (entities || []).forEach((e) => qs.append("entity", e));
  (checkTypes || []).forEach((c) => qs.append("check_type", c));
  (statuses || []).forEach((s) => qs.append("status", s));
  (withWhom || []).forEach((w) => qs.append("with_whom", w));
  if (filters?.period) qs.set("period", filters.period);

  const res = await authFetch(
    `${API_URL}/respond/issues?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) return [];
  const json = await res.json();
  return Array.isArray(json) ? json : [];
}

export async function getRespondHistory(
  _token,
  entity,
  account_code,
  check_type,
  issue_detail,
  rowid
) {
  const qs = new URLSearchParams();
  if (rowid) qs.set("rowid", rowid);
  else {
    qs.set("entity", entity);
    qs.set("account_code", account_code || "");
    qs.set("check_type", check_type);
    qs.set("issue_detail", issue_detail);
  }

  const res = await authFetch(
    `${API_URL}/respond/history?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) return [];
  return await res.json();
}

export async function submitRespond(_token, payload) {
  const fd = new FormData();
  fd.append("entity", payload.entity);
  fd.append("account_code", payload.account_code || "");
  fd.append("check_type", payload.check_type);
  fd.append("issue_detail", payload.issue_detail);
  fd.append("response_text", payload.response_text);
  fd.append("status", payload.status);
  if (payload.rowid) fd.append("rowid", payload.rowid);
  if (payload.period) fd.append("period", payload.period);
  if (payload.attachment) fd.append("attachment", payload.attachment);

  const res = await authFetch(`${API_URL}/respond/submit`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

export async function sendBackIssue(_token, payload) {
  const fd = new FormData();
  fd.append("entity", payload.entity);
  fd.append("account_code", payload.account_code || "");
  fd.append("check_type", payload.check_type);
  fd.append("issue_detail", payload.issue_detail);
  fd.append("response_text", payload.response_text);
  if (payload.rowid) fd.append("rowid", payload.rowid);
  if (payload.period) fd.append("period", payload.period);

  const res = await authFetch(`${API_URL}/respond/sendback`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

export async function rollforwardIssue(_token, payload) {
  const fd = new FormData();
  fd.append("entity", payload.entity);
  fd.append("account_code", payload.account_code || "");
  fd.append("check_type", payload.check_type);
  fd.append("issue_detail", payload.issue_detail);
  fd.append("response_text", payload.response_text);
  if (payload.rowid) fd.append("rowid", payload.rowid);
  if (payload.period) fd.append("period", payload.period);

  const res = await authFetch(`${API_URL}/respond/rollforward`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

export async function completeIssue(_token, payload) {
  const fd = new FormData();
  fd.append("entity", payload.entity);
  fd.append("account_code", payload.account_code || "");
  fd.append("check_type", payload.check_type);
  fd.append("issue_detail", payload.issue_detail);
  fd.append("response_text", payload.response_text);
  if (payload.rowid) fd.append("rowid", payload.rowid);
  if (payload.period) fd.append("period", payload.period);

  const res = await authFetch(`${API_URL}/respond/complete`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

export async function exportRespondIssues(_token, filters) {
  const qs = new URLSearchParams();

  const entities = filters?.entities || filters?.entity || [];
  const checkTypes = filters?.checkTypes || filters?.check_type || [];
  const statuses = filters?.statuses || filters?.status || [];
  const withWhom = filters?.withWhom || filters?.with_whom || [];

  (entities || []).forEach((e) => qs.append("entity", e));
  (checkTypes || []).forEach((c) => qs.append("check_type", c));
  (statuses || []).forEach((s) => qs.append("status", s));
  (withWhom || []).forEach((w) => qs.append("with_whom", w));
  if (filters?.period) qs.set("period", filters.period);

  const res = await authFetch(
    `${API_URL}/respond/export?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) throw new Error(await res.text());
  return await res.blob();
}

/* -----------------------------------------------------------------------
   Zone team
   ----------------------------------------------------------------------- */
export async function getZoneTeamIssues(_token, period) {
  const qs = new URLSearchParams();
  if (period) qs.set("period", period);
  const res = await authFetch(
    `${API_URL}/zone/issues?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) return [];
  return await res.json();
}

export async function getZoneHistory(_token, key) {
  const qs = new URLSearchParams();
  Object.entries(key || {}).forEach(([k, v]) => qs.set(k, String(v)));
  const res = await authFetch(
    `${API_URL}/zone/history?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) return [];
  return await res.json();
}

export async function submitZoneDecision(_token, payload) {
  const res = await authFetch(`${API_URL}/zone/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

/* -----------------------------------------------------------------------
   Rollforward
   ----------------------------------------------------------------------- */
export async function getRollforwardIssues(_token, period) {
  const qs = new URLSearchParams();
  if (period) qs.set("period", period);
  const res = await authFetch(
    `${API_URL}/rollforward/issues?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) return [];
  return await res.json();
}

export async function getRollforwardHistory(_token, key) {
  const qs = new URLSearchParams();
  Object.entries(key || {}).forEach(([k, v]) => qs.set(k, String(v)));
  const res = await authFetch(
    `${API_URL}/rollforward/history?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) return [];
  return await res.json();
}

export async function submitRollforwardNote(_token, payload) {
  const res = await authFetch(`${API_URL}/rollforward/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

/* -----------------------------------------------------------------------
   Entity summary
   ----------------------------------------------------------------------- */
export async function getEntitySummary(_token, params) {
  const qs = new URLSearchParams();
  (params?.entities || []).forEach((e) => qs.append("entity", e));
  if (params?.period) qs.set("period", params.period);

  const res = await authFetch(
    `${API_URL}/respond/entity_summary?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) throw new Error("fetch_entity_summary_failed");

  const json = await res.json();
  const rows = Array.isArray(json)
    ? json
    : Array.isArray(json?.rows)
      ? json.rows
      : [];
  return rows;
}

export async function exportEntitySummary(_token, params) {
  const qs = new URLSearchParams();
  (params?.entities || []).forEach((e) => qs.append("entity", e));
  if (params?.period) qs.set("period", params.period);

  const res = await authFetch(
    `${API_URL}/respond/entity_summary/export?${qs.toString()}`,
    { method: "GET" }
  );
  if (!res.ok) throw new Error(await res.text());
  return await res.blob();
}

/* -----------------------------------------------------------------------
   Entities notify (email)
   ----------------------------------------------------------------------- */
export async function notifyEntity(entityId, payload) {
  const safeId = encodeURIComponent(entityId);
  const res = await authFetch(`${API_URL}/api/entities/${safeId}/notify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

/* -----------------------------------------------------------------------
   Utils
   ----------------------------------------------------------------------- */
export async function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || `download_${Date.now()}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* -----------------------------------------------------------------------
   Password
   ----------------------------------------------------------------------- */
export async function changePassword(old_password, new_password) {
  const res = await authFetch(`${API_URL}/auth/change_password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ old_password, new_password }),
  });
  if (!res.ok) throw new Error(await res.text());
  return await res.json();
}

/* -----------------------------------------------------------------------
   Default export (AdminControlPanel.js expects default sometimes)
   ----------------------------------------------------------------------- */
export default api;