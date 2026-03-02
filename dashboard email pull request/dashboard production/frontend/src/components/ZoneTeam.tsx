import React, { useEffect, useMemo, useState } from "react";
import { useFilters } from "../context/FiltersContext";
import {
  getRespondIssues,
  getRespondHistory,
  sendBackIssue,
  rollforwardIssue,
  completeIssue,
  exportRespondIssues,
  type IssueHistory,
  type IssueRow,
} from "../services/api";

/* ---------- render ALL Excel columns (like Respond tab) ---------- */
function renderAllColumns(row: any) {
  const excel = row?._excel ?? row ?? {};
  const pinned = [
    "Entity",
    "Account Code",
    "Check Type",
    "Issue Type",
    "Issue Detail",
    "Correction / Explanation",
    "Status",
    "With Whom",
    "Period",
  ];

  const entries = Object.entries(excel)
    .filter(([k]) => k && !String(k).startsWith("_"))
    .sort(([a], [b]) => {
      const ia = pinned.indexOf(String(a));
      const ib = pinned.indexOf(String(b));
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return String(a).localeCompare(String(b));
    });

  return (
    <div className="kv-grid">
      {entries.map(([k, v]) => (
        <div key={String(k)} className="kv">
          <div className="kv-key">{String(k)}</div>
          <div className="kv-val">{v == null ? "" : String(v)}</div>
        </div>
      ))}
    </div>
  );
}

export default function ZoneControllingTeam() {
  const token = localStorage.getItem("token") || "";
  // Pull lastFileLabel just like Respond tab
  const { filters, currentPeriodLabel, lastFileLabel, loadingMeta } = useFilters();

  const [allRows, setAllRows] = useState<IssueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [key, setKey] = useState<{ entity: string; account_code: string; check_type: string; issue_detail: string; _rowid?: string } | null>(null);
  const [selectedRow, setSelectedRow] = useState<IssueRow | null>(null); // for showing _excel
  const [history, setHistory] = useState<IssueHistory[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true); setError(null);
      try {
        const rows = await getRespondIssues(token, {
          entities: filters.entities,
          checkTypes: filters.checkTypes,
          statuses: filters.statuses,
          withWhom: filters.withWhom,
          period: filters.period,
        });
        if (alive) setAllRows(rows);
      } catch (e: any) {
        if (alive) setError(e?.message || "Failed to load issues");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [token, filters.entities, filters.checkTypes, filters.statuses, filters.withWhom, filters.period]);

  // Zone view: Submitted + Complete
  const rows = useMemo(
    () => allRows.filter(r => {
      const s = (r.status || "").toLowerCase();
      return s === "submitted" || s === "complete";
    }),
    [allRows]
  );

  const openModal = async (r: IssueRow) => {
    const k = { entity: r.entity, account_code: r.account_code, check_type: r.check_type, issue_detail: r.issue_detail, _rowid: (r as any)._rowid };
    setKey(k);
    setSelectedRow(r);
    setOpen(true);
    try {
      const h = await getRespondHistory(token, k.entity, k.account_code, k.check_type, k.issue_detail);
      setHistory(Array.isArray(h) ? h : []);
    } catch { setHistory([]); }
  };
  const closeModal = () => { setOpen(false); setKey(null); setSelectedRow(null); setHistory([]); };

  const saveAction = async (nextStatus: "Complete" | "Send Back" | "Rollforward") => {
    if (!key) return;
    const txt = document.querySelector<HTMLTextAreaElement>("#zct-comment");
    const fileInput = document.querySelector<HTMLInputElement>("#zct-file");
    const response_text = (txt?.value || "").trim();
    const file = fileInput?.files?.[0] || null;

    if (!response_text) { alert("Please add a brief comment."); return; }

    try {
      setSaving(true);
      const saved =
        nextStatus === "Send Back"
          ? await sendBackIssue(token, { entity: key.entity, account_code: key.account_code, check_type: key.check_type, issue_detail: key.issue_detail, response_text, rowid: key._rowid, period: filters.period || "Current" })
          : nextStatus === "Rollforward"
          ? await rollforwardIssue(token, { entity: key.entity, account_code: key.account_code, check_type: key.check_type, issue_detail: key.issue_detail, response_text, rowid: key._rowid, period: filters.period || "Current" })
          : await completeIssue(token, { entity: key.entity, account_code: key.account_code, check_type: key.check_type, issue_detail: key.issue_detail, response_text, rowid: key._rowid, period: filters.period || "Current" });
      setHistory(h => [saved, ...h]);
      // Update visible list; zone keeps Submitted/Complete only
      const normalized = nextStatus === "Send Back" ? "Sent Back" : nextStatus;
      setAllRows(old =>
        old.map(r =>
          r.entity === key.entity &&
          r.account_code === key.account_code &&
          r.check_type === key.check_type &&
          r.issue_detail === key.issue_detail
            ? { ...r, status: normalized }
            : r
        )
      );
      closeModal();
    } catch (e: any) {
      alert(e?.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const downloadExcel = async () => {
    try {
      const blob = await exportRespondIssues(token, {
        entities: filters.entities,
        checkTypes: filters.checkTypes,
        // Force the same visibility rule as the Zone table
        statuses: ["Submitted", "Complete"],
        // keep the rest of the filters the user applied
        withWhom: filters.withWhom,
        period: filters.period,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "Zone tab_export.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(e?.message || "Export failed");
    }
  };


  const statusPill = (s: string) => {
    const k = (s || "").toLowerCase();
    const cls =
      k === "complete" ? "pill complete" :
      k === "submitted" ? "pill zone" :
      k === "sent back" ? "pill back" :
      k === "rollforward" ? "pill rf" :
      "pill open";
    return <span className={cls}>{s || "Open"}</span>;
  };

  return (
    <div className="zone-wrap respond-wrapper">
      <div className="page-title">Zone Controlling Team • <span>{currentPeriodLabel}</span></div>
      <div className="subtle">
        {loading ? "Loading…" : <>Showing <b>{rows.length}</b> {rows.length === 1 ? "issue" : "issues"}{loadingMeta ? "" : ` • Period: ${currentPeriodLabel}`}</>}
      </div>

      <div className="topbar">
        <div />
        <div className="actions">
          {lastFileLabel && <span className="muted" style={{ marginRight: 12 }}>Last refresh: {lastFileLabel}</span>}
          <button className="btn" onClick={downloadExcel}>Download (Excel)</button>
        </div>
      </div>

      <div className="card">
        <div className="table-scroll">
          <table className="grid">
            <thead>
              <tr>
                <th>Entity</th>
                <th>Account</th>
                <th>Check Type</th>
                <th>Issue Type</th>
                <th>Issue Detail</th>
                <th>Correction / Explanation</th>
                <th>Status</th>
                <th className="w-160"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.entity}│${r.account_code}│${r.check_type}│${i}`}>
                  <td>{r.entity}</td>
                  <td>{(r as any).account || r.account_code || ""}</td>
                  <td>{r.check_type}</td>
                  <td>{r.issue_type || ""}</td>
                  <td style={{ whiteSpace: "pre-wrap" }}>{r.issue_detail}</td>
                  <td style={{ whiteSpace: "pre-wrap" }}>{r.corr_exp || ""}</td>
                  <td>{statusPill(r.status)}</td>
                  <td className="text-right">
                    <button className="btn primary" onClick={() => openModal(r)}>View / Decide</button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && !loading && (
                <tr><td colSpan={8} className="empty">No validations to show for the selected filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {open && key && selectedRow && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="title">{key.entity} • {key.account_code}</div>
              <button className="icon-close" onClick={closeModal}>×</button>
            </div>
            <div className="modal-body">
              {/* LEFT: All Excel columns */}
              <div>
                <h4>All Excel Columns</h4>
                {renderAllColumns((selectedRow as any)?._excel || selectedRow)}

                <h4>History</h4>
                <ul className="hist-list">
                  {history.map((h, idx) => (
                    <li key={idx} className="bubble">
                      <div className="meta">
                        <b>{h.responder}</b>
                        {h.period && <> . {h.period}</>}
                        {" . "}{h.status}{" . "}{h.last_updated}
                        {h.attachment && (
                          <>
                            {" · "}
                            <a
                              href={`${(import.meta as any).env?.VITE_API_URL || (import.meta as any).env?.VITE_API_BASE || "https://aquilabackend2.azurewebsites.net"}/respond/attachment/${encodeURIComponent(h.attachment)}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Attachment
                            </a>
                          </>
                        )}
                      </div>
                      <div>{h.response}</div>
                    </li>
                  ))}
                  {history.length === 0 && <li className="empty">No history yet.</li>}
                </ul>
              </div>

              {/* RIGHT: Decision form */}
              <div>
                <div className="form-row">
                  <label>Decision</label>
                  <div className="row gap-2">
                    <button className="btn primary" disabled={saving} onClick={() => saveAction("Complete")}>Mark Complete</button>
                    <button className="btn" disabled={saving} onClick={() => saveAction("Send Back")}>Send Back</button>
                    <button className="btn" disabled={saving} onClick={() => saveAction("Rollforward")}>Rollforward</button>
                  </div>
                </div>
                <div className="form-row">
                  <label>Comment</label>
                  <textarea id="zct-comment" rows={6} placeholder="Add a short comment..."></textarea>
                </div>
                <div className="form-row">
                  <label>Attachment</label>
                  <input id="zct-file" type="file" />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .respond-wrapper { position: relative; z-index: 1; padding: 8px 12px 24px; }
        /* Persistent watermark */
        .respond-wrapper::before {
          content: ""; position: fixed; inset: 0; pointer-events: none;
          background-image: url("/aquila-watermark.png");
          background-repeat: no-repeat; background-position: 50% 50%;
          background-size: 60vw; opacity: 0.12; z-index: 0;
        }

        .page-title { font-size: 20px; font-weight: 600; margin: 4px 0 2px; }
        .subtle { color:#6b7280; margin: 0 0 10px; font-size:12px; }

        .topbar { display:flex; justify-content: space-between; align-items:center; margin: 6px 0 10px; }
        .actions { display:flex; align-items:center; gap:8px; }
        .muted { color:#6b7280; font-size:12px; }

        .card { background: rgba(255,255,255,.88); border: 1px solid #eee; border-radius: 10px; }
        .table-scroll { overflow: auto; }
        table.grid { width: 100%; border-collapse: collapse; font-size: 13px; }
        table.grid thead th { text-align: left; background: rgba(250,250,250,.90); border-bottom: 1px solid #eee; padding: 10px; position: sticky; top: 0; z-index: 2; }
        table.grid tbody td { padding: 10px; border-top: 1px solid #f3f4f6; vertical-align: top; background: rgba(255,255,255,.90); }
        .w-160 { width: 160px; }
        .text-right { text-align: right; }
        .empty { color: #6b7280; font-style: italic; }

        /* Buttons – ensure visible without hover */
        .btn { border:1px solid #e5e7eb; background:#fff; color:#1f2937; padding:6px 10px; border-radius:8px; cursor:pointer; }
        .btn:hover { background:#f8fafc; }
        .btn.primary { background:#e47200; color:#fff; border:none; }

        .modal-overlay { position:fixed; inset:0; background:rgba(0,0,0,.25); display:flex; align-items:center; justify-content:center; z-index:1000; }
        .modal { width: min(1100px, 96vw); background:#fff; border-radius:12px; overflow:hidden; z-index:1001; }
        .modal-header { display:flex; align-items:center; justify-content:space-between; padding: 12px 16px; border-bottom:1px solid #eee; }
        .modal-body { overflow:auto; max-height:65vh; padding:12px 16px 16px; display:grid; grid-template-columns: 1.2fr 1fr; gap:16px; }
        @media (max-width: 1100px) { .modal-body { grid-template-columns: 1fr; } }

        .hist-list { list-style:none; padding:0; margin:0; display:grid; gap:10px; }
        .hist-list .meta { font-size:12px; color:#4b5563; display:flex; gap:8px; align-items:center; flex-wrap: wrap; }
        .bubble { background:#f9fafb; border:1px solid #eee; padding:8px; border-radius:8px; white-space: pre-wrap; }

        .pill { padding:2px 8px; border-radius:999px; font-size:12px; }
        .pill.open { background:#fffbeb; color:#92400e; }
        .pill.back { background:#fef3f2; color:#b42318; }
        .pill.rf { background:#eef2ff; color:#3730a3; }
        .pill.zone { background:#eff6ff; color:#1e40af; }
        .pill.complete { background:#ecfdf5; color:#047857; }

        .form-row { display:grid; grid-template-columns:120px 1fr; gap:10px; align-items:center; margin:8px 0; }
        .row.gap-2 { display:flex; gap:8px; flex-wrap:wrap; }

        /* Key/value grid for "All Excel Columns" */
        .kv-grid { display:grid; grid-template-columns: 220px 1fr; gap:6px 12px; border:1px solid #eee; border-radius:8px; padding:10px; background:#fafafa; margin-bottom:12px; }
        .kv-key { font-weight:600; color:#374151; white-space: nowrap; }
        .kv-val { white-space: pre-wrap; }
      `}</style>
    </div>
  );
}
