// frontend/src/services/overview.ts
import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL?.trim() || "https://aquilabackend2.azurewebsites.net";

export type KPI = { total: number; open: number; complete: number; rollforward: number; send_back?: number };
export type PieItem = { name: string; value: number };
export type CompareItem = { status: string; current: number; previous: number };
export type TrendItem = { period: string; open: number; complete: number; rollforward: number };
export type IssueRow = Record<string, any>;
export type Timestamps = { last_file_updated?: string; last_refreshed?: string };

export type OverviewPayload = {
  kpis: KPI;
  pie: PieItem[];
  compare: CompareItem[];
  trend: TrendItem[];
  summary: IssueRow[];
  rollforward: IssueRow[];
  timestamps: Timestamps;
};

export async function getOverviewCombined(filters: {
  period?: string | null;
  entity?: string | null;
  status?: string | null;
  checkType?: string | null;
}): Promise<OverviewPayload> {
  const token = localStorage.getItem("token") || "";
  const params: Record<string, string> = {};
  if (filters.period) params.period = String(filters.period);
  if (filters.entity && filters.entity !== "All") params.entity = String(filters.entity);
  if (filters.status && filters.status !== "All") params.status = String(filters.status);
  if (filters.checkType && filters.checkType !== "All") params.check_type = String(filters.checkType);

  const { data } = await axios.get(`${API_BASE}/dashboard/overview`, {
    params,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    withCredentials: false,
    timeout: 20000,
  });
  return data as OverviewPayload;
}
