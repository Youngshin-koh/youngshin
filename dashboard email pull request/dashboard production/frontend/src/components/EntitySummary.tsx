import React, { useEffect, useMemo, useState } from "react";
import { useFilters } from "../context/FiltersContext";
import { getEntitySummary, exportEntitySummary, notifyEntity } from "../services/api";

type Row = {
  entity: string;
  open: number;
  submitted: number;
  sent_back: number;
  rf_prev: number;
  rf_curr: number;
  complete: number;
  total: number;
};

export default function EntitySummary() {
  const token = localStorage.getItem("token") || "";
  const { filters, currentPeriodLabel, lastFileLabel } = useFilters();

  // PROD-safe: only show Email button if user_email exists
  const userEmail = (localStorage.getItem("user_email") || "").trim().toLowerCase();
  const isAdmin = Boolean(userEmail);

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);

    (async () => {
      try {
        const data = await getEntitySummary(token, {
          entities: filters.entities,
          period: filters.period,
        });

        const arr = Array.isArray(data) ? (data as Row[]) : [];

        if (!alive) return;

        // DEV fallback: if no data, show dummy row
        if ((import.meta as any).env?.DEV && arr.length === 0) {
          setRows([
            {
              entity: "E_005",
              open: 0,
              submitted: 0,
              sent_back: 0,
              rf_prev: 0,
              rf_curr: 0,
              complete: 0,
              total: 0,
            },
          ]);
        } else {
          setRows(arr);
        }
      } catch (err) {
        console.error("getEntitySummary failed:", err);
        if (!alive) return;

        // DEV fallback on error
        if ((import.meta as any).env?.DEV) {
          setRows([
            {
              entity: "E_005",
              open: 0,
              submitted: 0,
              sent_back: 0,
              rf_prev: 0,
              rf_curr: 0,
              complete: 0,
              total: 0,
            },
          ]);
        } else {
          setRows([]);
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [token, filters.entities, filters.period]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return rows;
    return rows.filter((r) => (r.entity || "").toLowerCase().includes(s));
  }, [rows, q]);

  function toEntityId(raw: string) {
    const s = (raw || "").trim();

    // already E_005
    if (/^E_\d{3}$/i.test(s)) return s.toUpperCase();

    // "005 - ..." => E_005
    const m = s.match(/^(\d{3})\b/);
    if (m) return `E_${m[1]}`;

    return s;
  }

  const sendEmail = async (row: Row) => {
    try {
      if (!userEmail) {
        alert("No user_email found. Please login first.");
        return;
      }

      const entityId = toEntityId(row.entity);

      const subject = `${entityId} || ${currentPeriodLabel} close review`;

      const html = `
        <p>Please find the updates in your Entity from the below:</p>
        <ul>
          <li><b>Completed:</b> ${row.complete}</li>
          <li><b>Submitted:</b> ${row.submitted}</li>
          <li><b>Rollforward (Previous):</b> ${row.rf_prev}</li>
          <li><b>Rollforward (Current):</b> ${row.rf_curr}</li>
          <li><b>Sent Back:</b> ${row.sent_back}</li>
          <li><b>Open:</b> ${row.open}</li>
        </ul>
        <p>Please send adjustments back in 1 hour.</p>
        <p><i>Please do not reply to this email.</i></p>
      `;

      // Optional: keep for dev only
      if ((import.meta as any).env?.DEV) {
        console.log("DEBUG EMAIL PAYLOAD", { entityId, subject, html });
      }

      const res = await notifyEntity(entityId, { subject, html });

      alert(
        `OK: ${res.message}${
          res.recipients ? `\nRecipients: ${res.recipients.join(", ")}` : ""
        }`
      );
    } catch (e: any) {
      const msg = e?.response?.data?.detail || e?.message || "Email notify failed";
      alert(String(msg));
    }
  };

  const downloadExcel = async () => {
    try {
      const blob = await exportEntitySummary(token, {
        entities: filters.entities,
        period: filters.period,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "entity_summary.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(e?.message || "Export failed");
    }
  };

  return (
    <div className="entity-summary respond-wrapper">
      <div className="page-title">
        Entity Summary • <span>{currentPeriodLabel}</span>
      </div>
      <div className="subtle">
        {loading ? (
          "Loading…"
        ) : (
          <>
            Showing: <b>{filtered.length}</b>{" "}
            {filtered.length === 1 ? "entity" : "entities"}
          </>
        )}
      </div>

      <div className="topbar">
        <input
          className="search"
          placeholder="Search entity…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="actions">
          {lastFileLabel && (
            <span className="muted" style={{ marginRight: 12 }}>
              Last refresh: {lastFileLabel}
            </span>
          )}
          <button className="btn" onClick={downloadExcel}>
            Download (Excel)
          </button>
        </div>
      </div>

      <div className="card">
        <div className="table-scroll">
          <table className="grid">
            <colgroup>
              <col style={{ width: "460px" }} />
              <col style={{ width: "120px" }} />
              <col style={{ width: "120px" }} />
              <col style={{ width: "140px" }} />
              <col style={{ width: "160px" }} />
              <col style={{ width: "160px" }} />
              <col style={{ width: "120px" }} />
              <col style={{ width: "120px" }} />
              {isAdmin && <col style={{ width: "120px" }} />}
            </colgroup>
            <thead>
              <tr>
                <th>Entity</th>
                <th>Open</th>
                <th>Submitted</th>
                <th>Sent Back</th>
                <th>Rollforward (Prev)</th>
                <th>Rollforward (Curr)</th>
                <th>Complete</th>
                <th>Total</th>
                {isAdmin && <th>Email</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((r, i) => (
                <tr key={`${r.entity}|${i}`}>
                  <td className="entity-cell">{r.entity}</td>
                  <td>
                    <span className="pill open">{r.open ?? 0}</span>
                  </td>
                  <td>
                    <span className="pill submitted">{r.submitted ?? 0}</span>
                  </td>
                  <td>
                    <span className="pill sentback">{r.sent_back ?? 0}</span>
                  </td>
                  <td>
                    <span className="pill roll">{r.rf_prev ?? 0}</span>
                  </td>
                  <td>
                    <span className="pill roll">{r.rf_curr ?? 0}</span>
                  </td>
                  <td>
                    <span className="pill complete">{r.complete ?? 0}</span>
                  </td>
                  <td>{r.total ?? 0}</td>
                  {isAdmin && (
                    <td>
                      <button className="btn btn-email" onClick={() => sendEmail(r)}>
                        Email
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 9 : 8} className="empty">
                    No data to show.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <style>{`
        .btn { border:1px solid #e5e7eb; background:#fff; padding:6px 10px; border-radius:8px; cursor:pointer; }
        .btn-email { padding: 5px 10px; }
        .entity-summary { position: relative; z-index: 1; padding: 8px 12px 24px; }
        .respond-wrapper::before { content: ""; position: fixed; inset: 0; pointer-events: none; background-image: url("/aquila-watermark.png"); background-repeat: no-repeat; background-position: 50% 50%; background-size: 60vw; opacity: .10; z-index: 0; }
        .page-title { font-size: 20px; font-weight: 600; margin: 4px 0 2px; }
        .subtle { color:#6b7280; margin: 0 0 10px; font-size:12px; }
        .topbar { display:flex; gap:12px; align-items:center; justify-content: space-between; margin: 6px 0 10px; }
        .search { flex:1; border:1px solid #e5e7eb; padding:8px 10px; border-radius:8px; }
        .actions { display:flex; align-items:center; gap:8px; }
        .muted { color:#6b7280; font-size:12px; white-space:nowrap; }
        .card { background: rgba(255,255,255,.90); border: 1px solid #eee; border-radius: 10px; }
        .table-scroll { overflow:auto; }
        table.grid { width: 100%; border-collapse: collapse; font-size: 13px; table-layout: fixed; }
        thead th { text-align: left; background: rgba(250,250,250,.90); border-bottom: 1px solid #eee; padding: 10px; position: sticky; top: 0; z-index: 1; white-space: nowrap; }
        tbody td { padding: 10px; border-top: 1px solid #f3f4f6; vertical-align: top; background: rgba(255,255,255,.90); }
        .entity-cell { white-space: normal; word-break: break-word; }
        td:not(.entity-cell) { text-align:center; }
        .empty { color:#6b7280; font-style: italic; text-align:center; }
        .pill { display:inline-block; min-width: 28px; padding: 2px 8px; border-radius: 999px; font-size: 12px; text-align:center; }
        .pill.open { background:#fffbeb; color:#92400e; }
        .pill.submitted { background:#eff6ff; color:#1e40af; }
        .pill.sentback { background:#fef3f2; color:#b42318; }
        .pill.roll { background:#eef2ff; color:#3730a3; }
        .pill.complete { background:#ecfdf5; color:#047857; }
      `}</style>
    </div>
  );
}