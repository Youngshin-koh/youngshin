/* =======================================================================
   EMEA Finance Dashboard — api.ts
   Centralized API helpers used across the app.
   - Keeps existing helpers (auth, overview, respond, zone team, rollforward)
   - Adds _rowid + _excel support for stable history & full Excel columns
   - Updated to remove client-side Bearer/Authorization usage entirely
   ======================================================================= */

import axios, { AxiosInstance } from "axios";

/* -----------------------------------------------------------------------
   Base
   ----------------------------------------------------------------------- */

const API_BASE =
  (import.meta as any).env?.VITE_API_URL || "https://aquilabackend2.azurewebsites.net";

const api: AxiosInstance = axios.create({
  baseURL: API_BASE,
  timeout: 60_000,
  // NOTE: paramsSerializer ensures arrays become ?key=a&key=b (no [0], [1])
  paramsSerializer: { indexes: null as any },
  withCredentials: true, // <<< IMPORTANT: send/receive cookies by default
});
api.interceptors.request.use((config) => {
  // 프로젝트에서 로그인 유저 이메일이 어디 저장되는지에 따라 키가 다를 수 있어.
  // 아래는 흔한 후보들을 순서대로 체크
  const email =
    localStorage.getItem("user_email") ||
    localStorage.getItem("email") ||
    (() => {
      try {
        const u = JSON.parse(localStorage.getItem("user") || "null");
        return u?.email;
      } catch {
        return null;
      }
    })();

  if (email) {
    config.headers = config.headers || {};
    (config.headers as any)["X-User-Email"] = email;
  }

  return config;
});

// Kept for compatibility — returns empty (we don't use Authorization anymore)
export function authHeaders(_token?: string) {
  return {};
}

/* -----------------------------------------------------------------------
   Types
   ----------------------------------------------------------------------- */

export type IssueRow = {
  entity: string;
  account_code: string;
  check_type: string;
  issue_type: string;
  issue_detail: string;
  corr_exp?: string | null;
  status: string;
  last_updated?: string | null;
  responder?: string | null;
  period?: string | null;
  rowid?: string | null;
  // Full Excel row payload for modal “All Excel Columns”
  _excel?: Record<string, any>;
};

export type IssueHistory = {
  responder: string;
  response: string;
  status: string;
  last_updated: string;
  period?: string | null;
  attachment?: string | null;
};

export type IssueFilters = {
  entities?: string[];
  checkTypes?: string[];
  statuses?: string[];
  withWhom?: string[];
  period?: string | null;
};

/* -----------------------------------------------------------------------
   Normalizers
   ----------------------------------------------------------------------- */

function normalizeIssueRow(r: any): IssueRow {
  const row: IssueRow = {
    entity: r.entity ?? "",
    account_code: r.account_code ?? "",
    check_type: r.check_type ?? "",
    issue_type: r.issue_type ?? "",
    issue_detail: r.issue_detail ?? "",
    corr_exp: r.corr_exp ?? r.correction_explanation ?? null,
    status: r.status ?? "",
    last_updated: r.last_updated ?? null,
    responder: r.responder ?? null,
    period: r.period ?? null,
    rowid: r.rowid ?? r._rowid ?? null,
    _excel: r._excel ?? r.excel ?? r,
  };
  return row;
}

/* -----------------------------------------------------------------------
   Respond APIs
   ----------------------------------------------------------------------- */

// --- getRespondIssues: accept (filters) or (token, filters)
export async function getRespondIssues(filters: IssueFilters): Promise<IssueRow[]>;
export async function getRespondIssues(
  _token: string,
  filters: IssueFilters
): Promise<IssueRow[]>;
export async function getRespondIssues(a: any, b?: any): Promise<IssueRow[]> {
  const filters: IssueFilters = typeof a === "string" ? b || {} : a || {};
  try {
    const params: any = {};
    if (filters.entities?.length) params.entity = filters.entities;
    if (filters.checkTypes?.length) params.check_type = filters.checkTypes;
    if (filters.statuses?.length) params.status = filters.statuses;
    if (filters.withWhom?.length) params.with_whom = filters.withWhom;
    if (filters.period) params.period = filters.period;

    const { data } = await api.get<IssueRow[]>("/respond/issues", { params });
    return (data || []).map(normalizeIssueRow);
  } catch {
    return [];
  }
}

/** Prefer rowid; otherwise uses (entity, account_code, check_type, issue_detail) */
export async function getRespondHistory(
  _token: string | undefined,
  entity: string,
  account_code: string,
  check_type: string,
  issue_detail: string,
  rowid?: string
) {
  const params = rowid ? { rowid } : { entity, account_code, check_type, issue_detail };
  const { data } = await api.get<IssueHistory[]>("/respond/history", { params });
  return data;
}

/** Submit response; responders only set status "Submitted" */
const API = (import.meta as any).env?.VITE_API_URL || "https://aquilabackend2.azurewebsites.net";

export async function submitRespond(
  _token: string | undefined,
  payload: {
    entity: string;
    account_code: string;
    check_type: string;
    issue_detail: string;
    response_text: string;
    status: string;
    attachment?: File | null | undefined;
    rowid?: string;
    period?: string;
  }
) {
  const fd = new FormData();
  fd.append("entity", payload.entity);
  fd.append("account_code", payload.account_code);
  fd.append("check_type", payload.check_type);
  fd.append("issue_detail", payload.issue_detail);
  fd.append("response_text", payload.response_text);
  fd.append("status", payload.status);
  if (payload.rowid) fd.append("rowid", payload.rowid);
  if (payload.period) fd.append("period", payload.period);
  if (payload.attachment) fd.append("attachment", payload.attachment);

  const res = await fetch(`${API}/respond/submit`, {
    method: "POST",
    body: fd,
    credentials: "include",
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as IssueHistory;
}

export async function sendBackIssue(
  _token: string | undefined,
  body: {
    entity: string;
    account_code: string;
    check_type: string;
    issue_detail: string;
    response_text: string;
    rowid?: string;
    period?: string;
  }
) {
  const fd = new FormData();
  fd.set("entity", body.entity);
  fd.set("account_code", body.account_code);
  fd.set("check_type", body.check_type);
  fd.set("issue_detail", body.issue_detail);
  fd.set("response_text", body.response_text);
  if (body.rowid) fd.set("rowid", body.rowid);
  if (body.period) fd.set("period", body.period);

  const res = await fetch(`${API}/respond/sendback`, {
    method: "POST",
    body: fd,
    credentials: "include",
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as IssueHistory;
}

export async function rollforwardIssue(
  _token: string | undefined,
  body: {
    entity: string;
    account_code: string;
    check_type: string;
    issue_detail: string;
    response_text: string;
    rowid?: string;
    period?: string;
  }
) {
  const fd = new FormData();
  fd.set("entity", body.entity);
  fd.set("account_code", body.account_code);
  fd.set("check_type", body.check_type);
  fd.set("issue_detail", body.issue_detail);
  fd.set("response_text", body.response_text);
  if (body.rowid) fd.set("rowid", body.rowid);
  if (body.period) fd.set("period", body.period);

  const res = await fetch(`${API}/respond/rollforward`, {
    method: "POST",
    body: fd,
    credentials: "include",
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as IssueHistory;
}

export async function completeIssue(
  _token: string | undefined,
  body: {
    entity: string;
    account_code: string;
    check_type: string;
    issue_detail: string;
    response_text: string;
    rowid?: string;
    period?: string;
  }
) {
  const fd = new FormData();
  fd.set("entity", body.entity);
  fd.set("account_code", body.account_code);
  fd.set("check_type", body.check_type);
  fd.set("issue_detail", body.issue_detail);
  fd.set("response_text", body.response_text);
  if (body.rowid) fd.set("rowid", body.rowid);
  if (body.period) fd.set("period", body.period);

  const res = await fetch(`${API}/respond/complete`, {
    method: "POST",
    body: fd,
    credentials: "include",
  });
  if (!res.ok) throw new Error(await res.text());
  return (await res.json()) as IssueHistory;
}

export async function exportRespondIssues(
  _token: string | undefined,
  f: {
    entity?: string[];
    check_type?: string[];
    status?: string[];
    with_whom?: string[];
    period?: string | null;
  }
) {
  const params: any = {};
  if (f.entity?.length) params.entity = f.entity;
  if (f.check_type?.length) params.check_type = f.check_type;
  if (f.status?.length) params.status = f.status;
  if (f.with_whom?.length) params.with_whom = f.with_whom;
  if (f.period) params.period = f.period;

  const res = await fetch(`${API}/respond/export?` + new URLSearchParams(params as any), {
    method: "GET",
    credentials: "include",
  });
  if (!res.ok) throw new Error(await res.text());
  const blob = await res.blob();
  return blob;
}

/* -----------------------------------------------------------------------
   Entities notification (email)
   ----------------------------------------------------------------------- */

export async function notifyEntity(
  entityId: string,
  payload: { subject: string; html: string }
): Promise<{ message: string; recipients?: string[] }> {
  const safeId = encodeURIComponent(entityId);
  const { data } = await api.post(`/api/entities/${safeId}/notify`, payload);
  return data as { message: string; recipients?: string[] };
}