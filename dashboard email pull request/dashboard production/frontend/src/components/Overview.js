import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState, useDeferredValue } from "react";
import { useFilters } from "../context/FiltersContext";
import * as API from "../services/api";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, Legend, BarChart, Bar, XAxis, YAxis, CartesianGrid, LineChart, Line } from "recharts";
/* --------------------- palette --------------------- */
const C_OPEN = "#ffd343"; // light yellow
const C_SUB = "#ffa500"; // light orange
const C_BACK = "#ff0000"; // light red
const C_RF = "#3776ab"; // light blue
const C_DONE = "#52a736"; // light green
const C_ZONE = "#0f766e"; // dark teal
const C_ENT = "#7c3aed"; // plum
// Accept values that might be undefined or null and normalize safely
const norm = (s) => (s !== null && s !== void 0 ? s : "").toLowerCase();
/* ---------------- micro-cache for /respond/issues ---------------- */
const CACHE_TTL = 60000; // 60s
const cacheData = new Map();
const inflight = new Map();
function buildKey(params) {
    var _a;
    const order = (v) => Array.isArray(v) ? [...v].sort() : v;
    const obj = {
        entities: order(params.entities),
        checkTypes: order(params.checkTypes),
        statuses: order(params.statuses),
        withWhom: order(params.withWhom),
        period: (_a = params.period) !== null && _a !== void 0 ? _a : null,
    };
    return JSON.stringify(obj);
}
async function getIssuesCached(token, params) {
    const key = buildKey(params);
    const now = Date.now();
    const c = cacheData.get(key);
    if (c && now - c.ts < CACHE_TTL)
        return c.rows;
    const running = inflight.get(key);
    if (running)
        return running;
    const p = API.getRespondIssues(token, params)
        .then((rows) => {
        cacheData.set(key, { ts: Date.now(), rows: rows || [] });
        inflight.delete(key);
        return rows || [];
    })
        .catch((e) => { inflight.delete(key); throw e; });
    inflight.set(key, p);
    return p;
}
/* small debounce for filters (250ms) */
function useDebounced(value, delay = 250) {
    const [v, setV] = useState(value);
    const timer = useRef(null);
    useEffect(() => {
        if (timer.current)
            window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setV(value), delay);
        return () => { if (timer.current)
            window.clearTimeout(timer.current); };
    }, [value, delay]);
    return v;
}
export default function Overview() {
    var _a;
    const token = localStorage.getItem("token") || "";
    const { filters, currentPeriodLabel, lastFileLabel } = useFilters();
    // debounce filters to avoid rapid re-queries while user is selecting
    const debouncedFilters = useDebounced(filters, 250);
    // also defer rendering on heavy recalcs a tiny bit
    const deferredFilters = useDeferredValue(debouncedFilters);
    const [loading, setLoading] = useState(true);
    const [trendLoading, setTrendLoading] = useState(true);
    // period-aware widgets (cards, pie, big table)
    const [cards, setCards] = useState(null);
    const [withWhom, setWithWhom] = useState(null);
    const [issues, setIssues] = useState([]);
    // simple pagination to keep DOM tiny
    const [page, setPage] = useState(1);
    const pageSize = 100;
    useEffect(() => { setPage(1); }, [deferredFilters]); // reset to page 1 on filter change
    const pagedIssues = useMemo(() => {
        const start = (page - 1) * pageSize;
        return issues.slice(start, start + pageSize);
    }, [issues, page]);
    // period-agnostic widgets (computed client-side across periods)
    const [last3, setLast3] = useState([]);
    const [last6, setLast6] = useState([]);
    const [movers, setMovers] = useState([]);
    const [topEntities, setTopEntities] = useState([]);
    /* -------------------------------------------------
       1) Period-aware load (cards + withWhom + table)
       ------------------------------------------------- */
    useEffect(() => {
        let alive = true;
        (async () => {
            setLoading(true);
            try {
                const rows = await getIssuesCached(token, {
                    entities: deferredFilters.entities,
                    checkTypes: deferredFilters.checkTypes,
                    statuses: deferredFilters.statuses,
                    withWhom: deferredFilters.withWhom,
                    period: deferredFilters.period,
                });
                if (!alive)
                    return;
                setIssues(rows || []);
                // Cards
                const acc = { open: 0, submitted: 0, sent_back: 0, rollforward: 0, complete: 0 };
                let ec = 0, zc = 0;
                (rows || []).forEach((r) => {
                    const s = norm(r.status || "");
                    if (s === "open")
                        acc.open++;
                    else if (s === "submitted")
                        acc.submitted++;
                    else if (s === "sent back")
                        acc.sent_back++;
                    else if (s === "rollforward")
                        acc.rollforward++;
                    else
                        acc.complete++;
                    const w = norm(r.with_whom || "");
                    if (w.startsWith("zone"))
                        zc++;
                    else
                        ec++;
                });
                setCards({
                    open: acc.open,
                    submitted: acc.submitted,
                    sent_back: acc.sent_back,
                    rollforward: acc.rollforward,
                    complete: acc.complete,
                    total: (rows || []).length,
                    recurring: 0, // needs cross-period mapping; omitted
                });
                setWithWhom({ entity_controller: ec, zone_controlling_team: zc });
                // Top entities (current filters)
                const byEnt = {};
                (rows || []).forEach(r => {
                    const k = r.entity || "";
                    byEnt[k] = (byEnt[k] || 0) + 1;
                });
                const top = Object.entries(byEnt)
                    .map(([entity, total]) => ({ entity, total }))
                    .sort((a, b) => b.total - a.total)
                    .slice(0, 10);
                setTopEntities(top);
            }
            catch (e) {
                console.error("Overview period-aware load failed", e);
                if (alive) {
                    setIssues([]);
                    setCards(null);
                    setWithWhom(null);
                    setTopEntities([]);
                }
            }
            finally {
                if (alive)
                    setLoading(false);
            }
        })();
        return () => { alive = false; };
    }, [
        token,
        deferredFilters.entities,
        deferredFilters.checkTypes,
        deferredFilters.statuses,
        deferredFilters.withWhom,
        deferredFilters.period,
    ]);
    /* -------------------------------------------------
       2) Period-agnostic trends (last3/last6 + movers)
          This intentionally IGNORES filters.period
       ------------------------------------------------- */
    useEffect(() => {
        let alive = true;
        (async () => {
            setTrendLoading(true);
            try {
                const meta = typeof API.getRespondMeta === "function"
                    ? await API.getRespondMeta(token)
                    : null;
                const allPeriods = Array.isArray(meta === null || meta === void 0 ? void 0 : meta.periods) ? meta.periods : [deferredFilters.period];
                if (allPeriods.length === 0) {
                    if (alive) {
                        setLast3([]);
                        setLast6([]);
                        setMovers([]);
                    }
                    return;
                }
                const last6Labels = allPeriods.slice(-6);
                const last3Labels = allPeriods.slice(-3);
                // helper to fetch + aggregate a single period with current filters (except period itself)
                const fetchPoint = async (period) => {
                    const rows = await getIssuesCached(token, {
                        entities: deferredFilters.entities,
                        checkTypes: deferredFilters.checkTypes,
                        statuses: deferredFilters.statuses,
                        withWhom: deferredFilters.withWhom,
                        period,
                    });
                    const acc = { open: 0, submitted: 0, sent_back: 0, rollforward: 0, complete: 0 };
                    (rows || []).forEach((r) => {
                        const s = norm(r.status || "");
                        if (s === "open")
                            acc.open++;
                        else if (s === "submitted")
                            acc.submitted++;
                        else if (s === "sent back")
                            acc.sent_back++;
                        else if (s === "rollforward")
                            acc.rollforward++;
                        else
                            acc.complete++;
                    });
                    return { period, ...acc };
                };
                const [pts6, pts3] = await Promise.all([
                    Promise.all(last6Labels.map(fetchPoint)),
                    Promise.all(last3Labels.map(fetchPoint)),
                ]);
                // Movers vs previous month
                let moversRows = [];
                const curr = allPeriods[allPeriods.length - 1];
                const prev = allPeriods[allPeriods.length - 2];
                if (prev) {
                    const [currRows, prevRows] = await Promise.all([
                        getIssuesCached(token, {
                            entities: deferredFilters.entities,
                            checkTypes: deferredFilters.checkTypes,
                            statuses: deferredFilters.statuses,
                            withWhom: deferredFilters.withWhom,
                            period: curr,
                        }),
                        getIssuesCached(token, {
                            entities: deferredFilters.entities,
                            checkTypes: deferredFilters.checkTypes,
                            statuses: deferredFilters.statuses,
                            withWhom: deferredFilters.withWhom,
                            period: prev,
                        }),
                    ]);
                    const entCount = (rows) => {
                        const m = {};
                        (rows || []).forEach(r => { m[r.entity] = (m[r.entity] || 0) + 1; });
                        return m;
                    };
                    const a = entCount(currRows || []);
                    const b = entCount(prevRows || []);
                    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
                    moversRows = Array.from(keys).map(k => ({ entity: k, delta: (a[k] || 0) - (b[k] || 0) }))
                        .filter(x => x.delta !== 0)
                        .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
                        .slice(0, 10);
                }
                if (!alive)
                    return;
                setLast6(pts6);
                setLast3(pts3);
                setMovers(moversRows);
            }
            catch (e) {
                console.error("Overview trends load failed", e);
                if (alive) {
                    setLast3([]);
                    setLast6([]);
                    setMovers([]);
                }
            }
            finally {
                if (alive)
                    setTrendLoading(false);
            }
        })();
    }, [token, deferredFilters.entities, deferredFilters.checkTypes, deferredFilters.statuses, deferredFilters.withWhom]);
    const downloadAllIssues = async () => {
        try {
            if (typeof API.exportRespondIssues === "function") {
                const blob = await API.exportRespondIssues(token, {
                    entities: deferredFilters.entities,
                    checkTypes: deferredFilters.checkTypes,
                    statuses: deferredFilters.statuses,
                    withWhom: deferredFilters.withWhom,
                    period: deferredFilters.period,
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "overview_issues.xlsx";
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
            }
            else {
                const headers = ["Entity", "Account", "Check Type", "Issue Type", "Issue Detail", "Correction / Explanation", "Status", "With Whom"];
                const rows = issues.map(r => [
                    r.entity, r.account || r.account_code || "", r.check_type, r.issue_type,
                    (r.issue_detail || "").replace(/\n/g, " "),
                    (r.corr_exp || "").replace(/\n/g, " "),
                    r.status || "", r.with_whom || ""
                ]);
                const csv = [headers, ...rows].map(a => a.map(x => `"${String(x !== null && x !== void 0 ? x : "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
                const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "overview_issues.csv";
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
            }
        }
        catch (e) {
            alert((e === null || e === void 0 ? void 0 : e.message) || "Export failed");
        }
    };
    const statusData = useMemo(() => {
        var _a, _b, _c, _d, _e;
        return ([
            { name: "Open", value: (_a = cards === null || cards === void 0 ? void 0 : cards.open) !== null && _a !== void 0 ? _a : 0, color: C_OPEN },
            { name: "Submitted", value: (_b = cards === null || cards === void 0 ? void 0 : cards.submitted) !== null && _b !== void 0 ? _b : 0, color: C_SUB },
            { name: "Sent Back", value: (_c = cards === null || cards === void 0 ? void 0 : cards.sent_back) !== null && _c !== void 0 ? _c : 0, color: C_BACK },
            { name: "Rollforward", value: (_d = cards === null || cards === void 0 ? void 0 : cards.rollforward) !== null && _d !== void 0 ? _d : 0, color: C_RF },
            { name: "Complete", value: (_e = cards === null || cards === void 0 ? void 0 : cards.complete) !== null && _e !== void 0 ? _e : 0, color: C_DONE },
        ]);
    }, [cards]);
    const withWhomData = useMemo(() => {
        var _a, _b;
        return ([
            { name: "Entity Controller", value: (_a = withWhom === null || withWhom === void 0 ? void 0 : withWhom.entity_controller) !== null && _a !== void 0 ? _a : 0, color: C_ENT },
            { name: "Zone Controlling Team", value: (_b = withWhom === null || withWhom === void 0 ? void 0 : withWhom.zone_controlling_team) !== null && _b !== void 0 ? _b : 0, color: C_ZONE },
        ]);
    }, [withWhom]);
    const Card = ({ label, value, color }) => (_jsxs("div", { className: "kpi-card", children: [_jsx("div", { className: "kpi-label", children: label }), _jsx("div", { className: "kpi-value", style: { color }, children: value !== null && value !== void 0 ? value : 0 })] }));
    /* ---------- All Issues: col widths + resizer + mirrored scrollbar ---------- */
    // Match Respond table shared columns
    // Order: [Entity, Account, Check Type, Issue Type, Issue Detail, Correction, Status, With Whom]
    const defaultAllWidths = [
        168, // Entity (Respond)
        90, // Account (Respond)
        165, // Check Type (Respond)
        160, // Issue Type (Respond)
        252, // Issue Detail (Respond)
        96, // Correction / Explanation (Respond)
        120, // Status (Respond)
        160, // With Whom (new)
    ];
    const [allColW, setAllColW] = useState(defaultAllWidths);
    const onResizeAll = (index, e) => {
        var _a;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startW = (_a = allColW[index]) !== null && _a !== void 0 ? _a : defaultAllWidths[index];
        const onMove = (ev) => {
            const dx = ev.clientX - startX;
            setAllColW(prev => {
                const next = prev.slice();
                next[index] = Math.min(900, Math.max(90, startW + dx));
                return next;
            });
        };
        const onUp = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
    };
    // mirrored top scrollbar
    const allTopRef = useRef(null);
    const allTopInnerRef = useRef(null);
    const allBodyRef = useRef(null);
    useEffect(() => {
        const body = allBodyRef.current;
        const top = allTopRef.current;
        const topInner = allTopInnerRef.current;
        if (!body || !top || !topInner)
            return;
        const setWidths = () => { topInner.style.width = `${body.scrollWidth}px`; };
        setWidths();
        const onBody = () => { if (top.scrollLeft !== body.scrollLeft)
            top.scrollLeft = body.scrollLeft; };
        const onTop = () => { if (body.scrollLeft !== top.scrollLeft)
            body.scrollLeft = top.scrollLeft; };
        body.addEventListener("scroll", onBody, { passive: true });
        top.addEventListener("scroll", onTop, { passive: true });
        window.addEventListener("resize", setWidths);
        return () => {
            body.removeEventListener("scroll", onBody);
            top.removeEventListener("scroll", onTop);
            window.removeEventListener("resize", setWidths);
        };
    }, [pagedIssues, allColW]);
    // Status pill like Respond
    const statusPill = (s) => {
        const label = (s || "Open").trim();
        const k = label.toLowerCase();
        const cls = k === "complete" ? "pill complete" :
            k === "submitted" ? "pill zone" :
                k === "sent back" ? "pill back" :
                    k === "rollforward" ? "pill rf" :
                        "pill open";
        return _jsx("span", { className: cls, children: label });
    };
    return (_jsxs("div", { className: "overview-wrap respond-wrapper", children: [_jsxs("div", { className: "page-title", children: ["Overview \u2022 ", _jsx("span", { children: currentPeriodLabel })] }), _jsxs("div", { className: "subtle", children: [loading ? "Loading…" : _jsxs(_Fragment, { children: ["Showing ", _jsx("b", { children: (_a = cards === null || cards === void 0 ? void 0 : cards.total) !== null && _a !== void 0 ? _a : 0 }), " issues"] }), lastFileLabel && _jsxs("span", { className: "muted", children: ["Last refresh: ", lastFileLabel] })] }), _jsxs("div", { className: "kpi-row", children: [_jsx(Card, { label: "Open", value: cards === null || cards === void 0 ? void 0 : cards.open, color: C_OPEN }), _jsx(Card, { label: "Submitted", value: cards === null || cards === void 0 ? void 0 : cards.submitted, color: C_SUB }), _jsx(Card, { label: "Sent Back", value: cards === null || cards === void 0 ? void 0 : cards.sent_back, color: C_BACK }), _jsx(Card, { label: "Rollforward", value: cards === null || cards === void 0 ? void 0 : cards.rollforward, color: C_RF }), _jsx(Card, { label: "Complete", value: cards === null || cards === void 0 ? void 0 : cards.complete, color: C_DONE }), _jsx(Card, { label: "Total", value: cards === null || cards === void 0 ? void 0 : cards.total, color: "#111827" }), _jsx(Card, { label: "Recurring", value: cards === null || cards === void 0 ? void 0 : cards.recurring, color: "#111827" })] }), _jsxs("div", { className: "grid-2", children: [_jsxs("div", { className: "chart", children: [_jsx("div", { className: "chart-title", children: "Status Mix" }), _jsx("div", { className: "pie-wrap", children: _jsx(ResponsiveContainer, { width: "100%", height: 220, children: _jsxs(PieChart, { children: [_jsx(Pie, { data: statusData, dataKey: "value", nameKey: "name", outerRadius: 90, children: statusData.map((e, i) => _jsx(Cell, { fill: e.color }, i)) }), _jsx(Tooltip, {}), _jsx(Legend, {})] }) }) })] }), _jsxs("div", { className: "chart", children: [_jsx("div", { className: "chart-title", children: "With Whom" }), _jsx("div", { className: "pie-wrap", children: _jsx(ResponsiveContainer, { width: "100%", height: 220, children: _jsxs(PieChart, { children: [_jsx(Pie, { data: withWhomData, dataKey: "value", nameKey: "name", outerRadius: 90, children: withWhomData.map((e, i) => _jsx(Cell, { fill: e.color }, i)) }), _jsx(Tooltip, {}), _jsx(Legend, {})] }) }) })] })] }), _jsxs("div", { className: "grid-2", children: [_jsxs("div", { className: "chart", children: [_jsx("div", { className: "chart-title", children: "Last 3 Periods" }), trendLoading ? _jsx("div", { className: "empty", children: "Loading\u2026" }) :
                                last3.length ? (_jsx(ResponsiveContainer, { width: "100%", height: 260, children: _jsxs(BarChart, { data: last3, children: [_jsx(CartesianGrid, { strokeDasharray: "3 3" }), _jsx(XAxis, { dataKey: "period" }), _jsx(YAxis, {}), _jsx(Tooltip, {}), _jsx(Legend, {}), _jsx(Bar, { dataKey: "open", fill: C_OPEN, stackId: "s", name: "Open" }), _jsx(Bar, { dataKey: "submitted", fill: C_SUB, stackId: "s", name: "Submitted" }), _jsx(Bar, { dataKey: "sent_back", fill: C_BACK, stackId: "s", name: "Sent Back" }), _jsx(Bar, { dataKey: "rollforward", fill: C_RF, stackId: "s", name: "Rollforward" }), _jsx(Bar, { dataKey: "complete", fill: C_DONE, stackId: "s", name: "Complete" })] }) })) : _jsx("div", { className: "empty", children: "No data" })] }), _jsxs("div", { className: "chart", children: [_jsx("div", { className: "chart-title", children: "Last 6 Periods" }), trendLoading ? _jsx("div", { className: "empty", children: "Loading\u2026" }) :
                                last6.length ? (_jsx(ResponsiveContainer, { width: "100%", height: 260, children: _jsxs(LineChart, { data: last6, children: [_jsx(CartesianGrid, { strokeDasharray: "3 3" }), _jsx(XAxis, { dataKey: "period" }), _jsx(YAxis, {}), _jsx(Tooltip, {}), _jsx(Legend, {}), _jsx(Line, { type: "monotone", dataKey: "open", stroke: C_OPEN, name: "Open" }), _jsx(Line, { type: "monotone", dataKey: "submitted", stroke: C_SUB, name: "Submitted" }), _jsx(Line, { type: "monotone", dataKey: "sent_back", stroke: C_BACK, name: "Sent Back" }), _jsx(Line, { type: "monotone", dataKey: "rollforward", stroke: C_RF, name: "Rollforward" }), _jsx(Line, { type: "monotone", dataKey: "complete", stroke: C_DONE, name: "Complete" })] }) })) : _jsx("div", { className: "empty", children: "No data" })] })] }), _jsxs("div", { className: "grid-2", children: [_jsxs("div", { className: "chart", children: [_jsx("div", { className: "chart-title", children: "Top Entities (Current Filters)" }), topEntities.length ? (_jsxs("table", { className: "movers", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Entity" }), _jsx("th", { className: "text-right", children: "Total" })] }) }), _jsx("tbody", { children: topEntities.map((m, i) => (_jsxs("tr", { children: [_jsx("td", { children: m.entity }), _jsx("td", { className: "text-right", children: m.total })] }, `${m.entity}|${i}`))) })] })) : _jsx("div", { className: "empty", children: "No data" })] }), _jsxs("div", { className: "chart", children: [_jsx("div", { className: "chart-title", children: "Biggest Movers vs Prev" }), trendLoading ? _jsx("div", { className: "empty", children: "Loading\u2026" }) :
                                movers.length ? (_jsxs("table", { className: "movers", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Entity" }), _jsx("th", { className: "text-right", children: "\u0394" })] }) }), _jsx("tbody", { children: movers.map((m, i) => (_jsxs("tr", { children: [_jsx("td", { children: m.entity }), _jsx("td", { className: "text-right", children: m.delta > 0 ? `+${m.delta}` : m.delta })] }, `${m.entity}|${i}`))) })] })) : _jsx("div", { className: "empty", children: "No data" })] })] }), _jsxs("div", { className: "table-head", children: [_jsx("div", { className: "table-title", children: "All Issues (Current Filters)" }), _jsxs("div", { style: { display: "flex", gap: 8, alignItems: "center" }, children: [_jsxs("span", { className: "muted", style: { marginRight: 6 }, children: ["Page ", page, " / ", Math.max(1, Math.ceil(issues.length / pageSize))] }), _jsx("button", { className: "btn", onClick: () => setPage(p => Math.max(1, p - 1)), disabled: page <= 1, children: "Prev" }), _jsx("button", { className: "btn", onClick: () => setPage(p => Math.min(Math.ceil(issues.length / pageSize), p + 1)), disabled: page >= Math.ceil(issues.length / pageSize), children: "Next" }), _jsx("button", { className: "btn", onClick: downloadAllIssues, children: "Download (Excel)" })] })] }), _jsxs("div", { className: "card", children: [_jsx("div", { className: "hscroll-top", children: _jsx("div", { className: "hscroll-rail", ref: allTopRef, children: _jsx("div", { ref: allTopInnerRef, className: "hscroll-inner" }) }) }), _jsx("div", { className: "table-scroll", ref: allBodyRef, children: _jsxs("table", { className: "grid allissues", children: [_jsx("colgroup", { children: allColW.map((w, i) => _jsx("col", { style: { width: `${w}px` } }, i)) }), _jsx("thead", { children: _jsxs("tr", { children: [_jsxs("th", { children: ["Entity", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onResizeAll(0, e) })] }), _jsxs("th", { children: ["Account", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onResizeAll(1, e) })] }), _jsxs("th", { children: ["Check Type", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onResizeAll(2, e) })] }), _jsxs("th", { children: ["Issue Type", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onResizeAll(3, e) })] }), _jsxs("th", { children: ["Issue Detail", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onResizeAll(4, e) })] }), _jsxs("th", { className: "wrap-header", children: ["Correction / Explanation", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onResizeAll(5, e) })] }), _jsxs("th", { children: ["Status", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onResizeAll(6, e) })] }), _jsxs("th", { children: ["With Whom", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onResizeAll(7, e) })] })] }) }), _jsxs("tbody", { children: [pagedIssues.map((r, i) => (_jsxs("tr", { children: [_jsx("td", { children: r.entity }), _jsx("td", { children: r.account || r.account_code || "" }), _jsx("td", { children: r.check_type }), _jsx("td", { children: r.issue_type }), _jsx("td", { className: "wrap", children: r.issue_detail }), _jsx("td", { className: "wrap", children: r.corr_exp || "" }), _jsx("td", { className: "status-cell", children: statusPill(r.status) }), _jsx("td", { className: "who-cell", children: _jsx("span", { className: "pill who", style: {
                                                            background: norm(r.with_whom).startsWith("zone") ? C_ZONE : C_ENT,
                                                            color: "#fff"
                                                        }, children: r.with_whom }) })] }, `${r.entity}|${r.account_code}|${r.check_type}|${i}|${page}`))), !pagedIssues.length && !loading && (_jsx("tr", { children: _jsx("td", { colSpan: 8, className: "empty", children: "No issues to show." }) }))] })] }) })] }), _jsx("style", { children: `
        .overview-wrap { padding: 8px 12px 24px; }
        .page-title { font-size: 20px; font-weight: 600; margin: 4px 0 2px; }
        .subtle { color:#6b7280; margin: 0 0 8px; font-size:12px; display:flex; gap:12px; align-items:center; }
        .muted { margin-left:auto; }

        .kpi-row { display:grid; grid-template-columns: repeat(7, minmax(120px, 1fr)); gap:10px; margin:10px 0 14px; }
        .kpi-card { background:#fff; border:1px solid #eee; border-radius:10px; padding:10px 12px; }
        .kpi-label { color:#6b7280; font-size:12px; }
        .kpi-value { font-size:22px; font-weight:700; line-height:1.1; }

        .grid-2 { display:grid; grid-template-columns: 1fr 1fr; gap:12px; }
        .chart { background:#fff; border:1px solid #eee; border-radius:10px; padding:10px; }
        .chart-title { font-weight:600; margin-bottom:8px; }
        .empty { color:#6b7280; font-style:italic; padding:6px 0; }
        .pie-wrap { height:220px; }

        .movers { width:100%; border-collapse:collapse; table-layout:fixed; }
        .movers th, .movers td { border-top:1px solid #f3f4f6; padding:8px 10px; }
        .movers .text-right { text-align:right; }

        .table-head { display:flex; align-items:center; justify-content:space-between; margin:14px 0 6px; }
        .table-title { font-weight:600; }
        .btn { border:1px solid #e5e7eb; background:#fff; padding:6px 10px; border-radius:8px; cursor:pointer; }

        /* Cards / table containers */
        .card { background: rgba(255,255,255,.95); border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 1px 2px rgba(0,0,0,.03); }
        .card .table-scroll { overflow:auto; border-radius:12px; }

        /* Mirrored top horizontal scrollbar */
        .hscroll-top{ position: sticky; top: 0; z-index: 6; background: linear-gradient(to bottom, #fff, rgba(255,255,255,0.85)); padding: 6px 8px 4px; border-bottom: 1px solid #e5e7eb; border-top-left-radius: 12px; border-top-right-radius: 12px; }
        .hscroll-rail{ overflow-x: auto; overflow-y: hidden; height: 12px; }
        .hscroll-inner{ height: 1px; } /* width set via JS */

        table.grid { width:100%; border-collapse: separate; border-spacing:0; font-size:13px; table-layout:fixed; background:#fff; }
        table.grid thead th { text-align:left; background:#fafafa; border-bottom:1px solid #e5e7eb; padding:10px 12px; position:sticky; top:0; z-index:1; white-space:nowrap; }
        table.grid thead th.wrap-header { white-space: normal; line-height: 1.2; }
        table.grid tbody td { padding:10px 12px; border-top:1px solid #f3f4f6; vertical-align:top; white-space: normal !important; word-break: break-word; }
        .wrap{ white-space: pre-wrap; }
        .status-cell, .who-cell{ white-space: nowrap; }

        /* column resizer */
        th{ position: relative; }
        .col-resizer{ position:absolute; right:0; top:0; width:8px; height:100%; cursor:col-resize; user-select:none; background: rgba(0,0,0,.10); opacity:0; transition: opacity .12s; }
        th:hover .col-resizer{ opacity:.5; }

        /* Pills – match Respond */
        .pill { padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700; letter-spacing:.2px; display:inline-block; border:1px solid transparent; }
        .pill.open { background:#fffbeb; color:#92400e; border-color:#fde68a; }
        .pill.back { background:#fef3f2; color:#b42318; border-color:#fecaca; }
        .pill.rf { background:#eef2ff; color:#3730a3; border-color:#c7d2fe; }
        .pill.zone { background:#eff6ff; color:#1e40af; border-color:#bfdbfe; }
        .pill.complete { background:#ecfdf5; color:#047857; border-color:#a7f3d0; }
        .pill.who { font-weight:600; } /* keep With Whom custom colors via inline background */
      ` })] }));
}
