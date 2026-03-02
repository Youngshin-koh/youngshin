var _a;
// frontend/src/services/overview.ts
import axios from "axios";
const API_BASE = ((_a = import.meta.env.VITE_API_URL) === null || _a === void 0 ? void 0 : _a.trim()) || "https://aquilabackend2.azurewebsites.net";
export async function getOverviewCombined(filters) {
    const token = localStorage.getItem("token") || "";
    const params = {};
    if (filters.period)
        params.period = String(filters.period);
    if (filters.entity && filters.entity !== "All")
        params.entity = String(filters.entity);
    if (filters.status && filters.status !== "All")
        params.status = String(filters.status);
    if (filters.checkType && filters.checkType !== "All")
        params.check_type = String(filters.checkType);
    const { data } = await axios.get(`${API_BASE}/dashboard/overview`, {
        params,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        withCredentials: false,
        timeout: 20000,
    });
    return data;
}
