import React, { useEffect, useMemo, useRef, useState, useDeferredValue } from "react";
import { useFilters } from "../context/FiltersContext";
import * as API from "../services/api";
import {
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip, Legend,
  BarChart, Bar, XAxis, YAxis, CartesianGrid,
  LineChart, Line
} from "recharts";

/* --------------------- palette --------------------- */
const C_OPEN = "#ffd343";        // light yellow
const C_SUB  = "#ffa500";        // light orange
const C_BACK = "#ff0000";        // light red
const C_RF   = "#3776ab";        // light blue
const C_DONE = "#52a736";        // light green
const C_ZONE = "#0f766e";        // dark teal
const C_ENT  = "#7c3aed";        // plum

type IssueRow = API.IssueRow;
type CardCounts = {
  open: number; submitted: number; sent_back: number; rollforward: number; complete: number; total: number; recurring: number;
};
type WithWhomSplit = { entity_controller: number; zone_controlling_team: number };
type PeriodPoint = { period: string; open: number; submitted: number; sent_back: number; rollforward: number; complete: number };
type MoversRow = { entity: string; delta: number };

// Accept values that might be undefined or null and normalize safely
const norm = (s?: string | null) => (s ?? "").toLowerCase();

/* ---------------- micro-cache for /respond/issues ---------------- */
const CACHE_TTL = 60_000; // 60s
const cacheData = new Map<string, { ts: number; rows: IssueRow[] }>();
const inflight = new Map<string, Promise<IssueRow[]>>();

function buildKey(params: any) {
  const order = (v: any) => Array.isArray(v) ? [...v].sort() : v;
  const obj = {
    entities: order(params.entities),
    checkTypes: order(params.checkTypes),
    statuses: order(params.statuses),
    withWhom: order(params.withWhom),
    period: params.period ?? null,
  };
  return JSON.stringify(obj);
}

async function getIssuesCached(token: string, params: any): Promise<IssueRow[]> {
  const key = buildKey(params);
  const now = Date.now();

  const c = cacheData.get(key);
  if (c && now - c.ts < CACHE_TTL) return c.rows;

  const running = inflight.get(key);
  if (running) return running;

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
function useDebounced<T>(value: T, delay = 250) {
  const [v, setV] = useState(value);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setV(value), delay);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [value, delay]);
  return v;
}

export default function Overview() {
  const token = localStorage.getItem("token") || "";
  const { filters, currentPeriodLabel, lastFileLabel } = useFilters();

  // debounce filters to avoid rapid re-queries while user is selecting
  const debouncedFilters = useDebounced(filters, 250);
  // also defer rendering on heavy recalcs a tiny bit
  const deferredFilters = useDeferredValue(debouncedFilters);

  const [loading, setLoading] = useState(true);
  const [trendLoading, setTrendLoading] = useState(true);

  // period-aware widgets (cards, pie, big table)
  const [cards, setCards] = useState<CardCounts | null>(null);
  const [withWhom, setWithWhom] = useState<WithWhomSplit | null>(null);
  const [issues, setIssues] = useState<IssueRow[]>([]);

  // simple pagination to keep DOM tiny
  const [page, setPage] = useState(1);
  const pageSize = 100;
  useEffect(() => { setPage(1); }, [deferredFilters]); // reset to page 1 on filter change
  const pagedIssues = useMemo(() => {
    const start = (page - 1) * pageSize;
    return issues.slice(start, start + pageSize);
  }, [issues, page]);

  // period-agnostic widgets (computed client-side across periods)
  const [last3, setLast3] = useState<PeriodPoint[]>([]);
  const [last6, setLast6] = useState<PeriodPoint[]>([]);
  const [movers, setMovers] = useState<MoversRow[]>([]);
  const [topEntities, setTopEntities] = useState<Array<{ entity:string; total:number }>>([]);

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

        if (!alive) return;
        setIssues(rows || []);

        // Cards
        const acc = { open: 0, submitted: 0, sent_back: 0, rollforward: 0, complete: 0 };
        let ec = 0, zc = 0;

        (rows || []).forEach((r) => {
          const s = norm(r.status || "");
          if (s === "open") acc.open++;
          else if (s === "submitted") acc.submitted++;
          else if (s === "sent back") acc.sent_back++;
          else if (s === "rollforward") acc.rollforward++;
          else acc.complete++;

          const w = norm(r.with_whom || "");
          if (w.startsWith("zone")) zc++; else ec++;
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
        const byEnt: Record<string, number> = {};
        (rows || []).forEach(r => {
          const k = r.entity || "";
          byEnt[k] = (byEnt[k] || 0) + 1;
        });
        const top = Object.entries(byEnt)
          .map(([entity, total]) => ({ entity, total }))
          .sort((a,b) => b.total - a.total)
          .slice(0, 10);
        setTopEntities(top);

      } catch (e) {
        console.error("Overview period-aware load failed", e);
        if (alive) {
          setIssues([]);
          setCards(null);
          setWithWhom(null);
          setTopEntities([]);
        }
      } finally {
        if (alive) setLoading(false);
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
        const meta = typeof (API as any).getRespondMeta === "function"
          ? await (API as any).getRespondMeta(token)
          : null;

        const allPeriods: string[] = Array.isArray(meta?.periods) ? meta.periods : [deferredFilters.period];
        if (allPeriods.length === 0) {
          if (alive) { setLast3([]); setLast6([]); setMovers([]); }
          return;
        }

        const last6Labels = allPeriods.slice(-6);
        const last3Labels = allPeriods.slice(-3);

        // helper to fetch + aggregate a single period with current filters (except period itself)
        const fetchPoint = async (period: string): Promise<PeriodPoint> => {
          const rows = await getIssuesCached(token, {
            entities: deferredFilters.entities,
            checkTypes: deferredFilters.checkTypes,
            statuses: deferredFilters.statuses,
            withWhom: deferredFilters.withWhom,
            period,
          });
          const acc = { open:0, submitted:0, sent_back:0, rollforward:0, complete:0 };
          (rows || []).forEach((r) => {
            const s = norm(r.status || "");
            if (s === "open") acc.open++;
            else if (s === "submitted") acc.submitted++;
            else if (s === "sent back") acc.sent_back++;
            else if (s === "rollforward") acc.rollforward++;
            else acc.complete++;
          });
          return { period, ...acc };
        };

        const [pts6, pts3] = await Promise.all([
          Promise.all(last6Labels.map(fetchPoint)),
          Promise.all(last3Labels.map(fetchPoint)),
        ]);

        // Movers vs previous month
        let moversRows: MoversRow[] = [];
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
          const entCount = (rows: IssueRow[]) => {
            const m: Record<string, number> = {};
            (rows || []).forEach(r => { m[r.entity] = (m[r.entity] || 0) + 1; });
            return m;
          };
          const a = entCount(currRows || []);
          const b = entCount(prevRows || []);
          const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
          moversRows = Array.from(keys).map(k => ({ entity: k, delta: (a[k] || 0) - (b[k] || 0) }))
            .filter(x => x.delta !== 0)
            .sort((x,y) => Math.abs(y.delta) - Math.abs(x.delta))
            .slice(0, 10);
        }

        if (!alive) return;
        setLast6(pts6);
        setLast3(pts3);
        setMovers(moversRows);
      } catch (e) {
        console.error("Overview trends load failed", e);
        if (alive) { setLast3([]); setLast6([]); setMovers([]); }
      } finally {
        if (alive) setTrendLoading(false);
      }
    })();
  }, [token, deferredFilters.entities, deferredFilters.checkTypes, deferredFilters.statuses, deferredFilters.withWhom]);

  const downloadAllIssues = async () => {
    try {
      if (typeof (API as any).exportRespondIssues === "function") {
        const blob = await (API as any).exportRespondIssues(token, {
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
      } else {
        const headers = ["Entity","Account","Check Type","Issue Type","Issue Detail","Correction / Explanation","Status","With Whom"];
        const rows = issues.map(r => [
          r.entity, r.account || r.account_code || "", r.check_type, r.issue_type,
          (r.issue_detail || "").replace(/\n/g, " "),
          (r.corr_exp || "").replace(/\n/g, " "),
          r.status || "", r.with_whom || ""
        ]);
        const csv = [headers, ...rows].map(a => a.map(x => `"${String(x ?? "").replace(/"/g,'""')}"`).join(",")).join("\r\n");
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
    } catch (e: any) {
      alert(e?.message || "Export failed");
    }
  };

  const statusData = useMemo(() => ([
    { name: "Open", value: cards?.open ?? 0, color: C_OPEN },
    { name: "Submitted", value: cards?.submitted ?? 0, color: C_SUB },
    { name: "Sent Back", value: cards?.sent_back ?? 0, color: C_BACK },
    { name: "Rollforward", value: cards?.rollforward ?? 0, color: C_RF },
    { name: "Complete", value: cards?.complete ?? 0, color: C_DONE },
  ]), [cards]);

  const withWhomData = useMemo(() => ([
    { name: "Entity Controller", value: withWhom?.entity_controller ?? 0, color: C_ENT },
    { name: "Zone Controlling Team", value: withWhom?.zone_controlling_team ?? 0, color: C_ZONE },
  ]), [withWhom]);

  const Card = ({ label, value, color }: { label: string; value?: number; color: string }) => (
    <div className="kpi-card">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value" style={{ color }}>{value ?? 0}</div>
    </div>
  );

  /* ---------- All Issues: col widths + resizer + mirrored scrollbar ---------- */
  // Match Respond table shared columns
  // Order: [Entity, Account, Check Type, Issue Type, Issue Detail, Correction, Status, With Whom]
  const defaultAllWidths = [
    168, // Entity (Respond)
    90,  // Account (Respond)
    165, // Check Type (Respond)
    160, // Issue Type (Respond)
    252, // Issue Detail (Respond)
    96,  // Correction / Explanation (Respond)
    120, // Status (Respond)
    160, // With Whom (new)
  ];
  const [allColW, setAllColW] = useState<number[]>(defaultAllWidths);

  const onResizeAll = (index: number, e: React.MouseEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = allColW[index] ?? defaultAllWidths[index];

    const onMove = (ev: MouseEvent) => {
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
  const allTopRef = useRef<HTMLDivElement | null>(null);
  const allTopInnerRef = useRef<HTMLDivElement | null>(null);
  const allBodyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const body = allBodyRef.current;
    const top = allTopRef.current;
    const topInner = allTopInnerRef.current;
    if (!body || !top || !topInner) return;

    const setWidths = () => { topInner.style.width = `${body.scrollWidth}px`; };
    setWidths();

    const onBody = () => { if (top.scrollLeft !== body.scrollLeft) top.scrollLeft = body.scrollLeft; };
    const onTop = () => { if (body.scrollLeft !== top.scrollLeft) body.scrollLeft = top.scrollLeft; };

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
  const statusPill = (s?: string | null) => {
    const label = (s || "Open").trim();
    const k = label.toLowerCase();
    const cls =
      k === "complete" ? "pill complete" :
      k === "submitted" ? "pill zone" :
      k === "sent back" ? "pill back" :
      k === "rollforward" ? "pill rf" :
      "pill open";
    return <span className={cls}>{label}</span>;
  };

  return (
    <div className="overview-wrap respond-wrapper">
      <div className="page-title">Overview • <span>{currentPeriodLabel}</span></div>
      <div className="subtle">
        {loading ? "Loading…" : <>Showing <b>{cards?.total ?? 0}</b> issues</>}
        {lastFileLabel && <span className="muted">Last refresh: {lastFileLabel}</span>}
      </div>

      {/* KPI cards */}
      <div className="kpi-row">
        <Card label="Open"        value={cards?.open}        color={C_OPEN} />
        <Card label="Submitted"   value={cards?.submitted}   color={C_SUB} />
        <Card label="Sent Back"   value={cards?.sent_back}   color={C_BACK} />
        <Card label="Rollforward" value={cards?.rollforward} color={C_RF} />
        <Card label="Complete"    value={cards?.complete}    color={C_DONE} />
        <Card label="Total"       value={cards?.total}       color="#111827" />
        <Card label="Recurring"   value={cards?.recurring}   color="#111827" />
      </div>

      {/* Status mix & With whom */}
      <div className="grid-2">
        <div className="chart">
          <div className="chart-title">Status Mix</div>
          <div className="pie-wrap">
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={statusData} dataKey="value" nameKey="name" outerRadius={90}>
                  {statusData.map((e, i) => <Cell key={i} fill={e.color} />)}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="chart">
          <div className="chart-title">With Whom</div>
          <div className="pie-wrap">
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={withWhomData} dataKey="value" nameKey="name" outerRadius={90}>
                  {withWhomData.map((e, i) => <Cell key={i} fill={e.color} />)}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Trends */}
      <div className="grid-2">
        <div className="chart">
          <div className="chart-title">Last 3 Periods</div>
          {trendLoading ? <div className="empty">Loading…</div> :
            last3.length ? (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={last3}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="open" fill={C_OPEN} stackId="s" name="Open" />
                  <Bar dataKey="submitted" fill={C_SUB} stackId="s" name="Submitted" />
                  <Bar dataKey="sent_back" fill={C_BACK} stackId="s" name="Sent Back" />
                  <Bar dataKey="rollforward" fill={C_RF} stackId="s" name="Rollforward" />
                  <Bar dataKey="complete" fill={C_DONE} stackId="s" name="Complete" />
                </BarChart>
              </ResponsiveContainer>
            ) : <div className="empty">No data</div>}
        </div>

        <div className="chart">
          <div className="chart-title">Last 6 Periods</div>
          {trendLoading ? <div className="empty">Loading…</div> :
            last6.length ? (
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={last6}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="open" stroke={C_OPEN} name="Open" />
                  <Line type="monotone" dataKey="submitted" stroke={C_SUB} name="Submitted" />
                  <Line type="monotone" dataKey="sent_back" stroke={C_BACK} name="Sent Back" />
                  <Line type="monotone" dataKey="rollforward" stroke={C_RF} name="Rollforward" />
                  <Line type="monotone" dataKey="complete" stroke={C_DONE} name="Complete" />
                </LineChart>
              </ResponsiveContainer>
            ) : <div className="empty">No data</div>}
        </div>
      </div>

      {/* Top entities & Movers */}
      <div className="grid-2">
        <div className="chart">
          <div className="chart-title">Top Entities (Current Filters)</div>
          {topEntities.length ? (
            <table className="movers">
              <thead><tr><th>Entity</th><th className="text-right">Total</th></tr></thead>
              <tbody>
                {topEntities.map((m, i) => (
                  <tr key={`${m.entity}|${i}`}>
                    <td>{m.entity}</td>
                    <td className="text-right">{m.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="empty">No data</div>}
        </div>

        <div className="chart">
          <div className="chart-title">Biggest Movers vs Prev</div>
          {trendLoading ? <div className="empty">Loading…</div> :
            movers.length ? (
              <table className="movers">
                <thead><tr><th>Entity</th><th className="text-right">Δ</th></tr></thead>
                <tbody>
                  {movers.map((m, i) => (
                    <tr key={`${m.entity}|${i}`}>
                      <td>{m.entity}</td>
                      <td className="text-right">{m.delta > 0 ? `+${m.delta}` : m.delta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty">No data</div>}
        </div>
      </div>

      {/* All issues */}
      <div className="table-head">
        <div className="table-title">All Issues (Current Filters)</div>
        <div style={{ display:"flex", gap:8, alignItems:"center" }}>
          <span className="muted" style={{ marginRight:6 }}>Page {page} / {Math.max(1, Math.ceil(issues.length / pageSize))}</span>
          <button className="btn" onClick={() => setPage(p => Math.max(1, p-1))} disabled={page<=1}>Prev</button>
          <button className="btn" onClick={() => setPage(p => Math.min(Math.ceil(issues.length / pageSize), p+1))} disabled={page>=Math.ceil(issues.length / pageSize)}>Next</button>
          <button className="btn" onClick={downloadAllIssues}>Download (Excel)</button>
        </div>
      </div>

      <div className="card">
        {/* Sticky mirrored horizontal scrollbar (like Respond) */}
        <div className="hscroll-top">
          <div className="hscroll-rail" ref={allTopRef}>
            <div ref={allTopInnerRef} className="hscroll-inner" />
          </div>
        </div>

        <div className="table-scroll" ref={allBodyRef}>
          <table className="grid allissues">
            <colgroup>
              {allColW.map((w, i) => <col key={i} style={{ width: `${w}px` }} />)}
            </colgroup>
            <thead>
              <tr>
                <th>Entity<span className="col-resizer" onMouseDown={(e) => onResizeAll(0, e)} /></th>
                <th>Account<span className="col-resizer" onMouseDown={(e) => onResizeAll(1, e)} /></th>
                <th>Check Type<span className="col-resizer" onMouseDown={(e) => onResizeAll(2, e)} /></th>
                <th>Issue Type<span className="col-resizer" onMouseDown={(e) => onResizeAll(3, e)} /></th>
                <th>Issue Detail<span className="col-resizer" onMouseDown={(e) => onResizeAll(4, e)} /></th>
                <th className="wrap-header">Correction / Explanation<span className="col-resizer" onMouseDown={(e) => onResizeAll(5, e)} /></th>
                <th>Status<span className="col-resizer" onMouseDown={(e) => onResizeAll(6, e)} /></th>
                <th>With Whom<span className="col-resizer" onMouseDown={(e) => onResizeAll(7, e)} /></th>
              </tr>
            </thead>
            <tbody>
              {pagedIssues.map((r, i) => (
                <tr key={`${r.entity}|${r.account_code}|${r.check_type}|${i}|${page}`}>
                  <td>{r.entity}</td>
                  <td>{r.account || r.account_code || ""}</td>
                  <td>{r.check_type}</td>
                  <td>{r.issue_type}</td>
                  <td className="wrap">{r.issue_detail}</td>
                  <td className="wrap">{r.corr_exp || ""}</td>
                  <td className="status-cell">{statusPill(r.status)}</td>
                  <td className="who-cell">
                    <span
                      className="pill who"
                      style={{
                        background: norm(r.with_whom).startsWith("zone") ? C_ZONE : C_ENT,
                        color: "#fff"
                      }}
                    >
                      {r.with_whom}
                    </span>
                  </td>
                </tr>
              ))}
              {!pagedIssues.length && !loading && (
                <tr><td colSpan={8} className="empty">No issues to show.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <style>{`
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
      `}</style>
    </div>
  );
}
