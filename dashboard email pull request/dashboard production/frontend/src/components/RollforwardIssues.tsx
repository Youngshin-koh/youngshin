import React, { useEffect, useMemo, useState } from "react";
import { useFilters } from "../context/FiltersContext";
import {
  getRespondIssues,
  getRespondHistory,
  submitRespond,
  exportRespondIssues,
  type IssueHistory,
  type IssueRow,
} from "../services/api";

/* ---------- render ALL Excel columns (same as Respond tab) ---------- */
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

export default function RollforwardIssues() {
  const token = localStorage.getItem("token") || "";
  const { filters, currentPeriodLabel, lastFileLabel } = useFilters();

  const [allRows, setAllRows] = useState<IssueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [key, setKey] = useState<{
    entity: string; account_code: string; check_type: string; issue_detail: string
  } | null>(null);
  const [selectedRow, setSelectedRow] = useState<IssueRow | null>(null);
  const [history, setHistory] = useState<IssueHistory[]>([]);
  const [saving, setSaving] = useState(false);

  /* ---------- load table (server constrained to Rollforward) ---------- */
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true); setError(null);
      try {
        const rows = await getRespondIssues(token, {
          entities: filters.entities,
          checkTypes: filters.checkTypes,
          statuses: ["Rollforward"],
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
  }, [token, filters.entities, filters.checkTypes, filters.withWhom, filters.period]);

  const rows = useMemo(
    () => allRows.filter(r => (r.status || "").toLowerCase() === "rollforward"),
    [allRows]
  );

  /* ---------- open modal ---------- */
  const openModal = async (r: IssueRow) => {
    const k = { entity: r.entity, account_code: r.account_code, check_type: r.check_type, issue_detail: r.issue_detail };
    setKey(k);
    setSelectedRow(r);
    setOpen(true);
    try {
      const h = await getRespondHistory(token, k.entity, k.account_code, k.check_type, k.issue_detail);
      setHistory(Array.isArray(h) ? h : []);
    } catch {
      setHistory([]);
    }
  };
  const closeModal = () => { setOpen(false); setKey(null); setSelectedRow(null); setHistory([]); };

  /* ---------- submit response (keeps Rollforward) ---------- */
  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!key) return;

    const fd = new FormData(e.currentTarget);
    const response_text = String(fd.get("response_text") || "").trim();
    const file = (fd.get("attachment") as File) || null;

    if (!response_text) { alert("Response text is required"); return; }

    try {
      setSaving(true);
      const saved = await submitRespond(token, {
        entity: key.entity,
        account_code: key.account_code,
        check_type: key.check_type,
        issue_detail: key.issue_detail,
        response_text,
        status: "Rollforward" as any,
        attachment: file && file.size ? file : null,
        rowid: (selectedRow as any)?._rowid,
      });
      setHistory((h) => [saved, ...h]);
      // keep status shown as Rollforward
      setAllRows((list) =>
        list.map(r =>
          r.entity === key.entity &&
          r.account_code === key.account_code &&
          r.check_type === key.check_type &&
          r.issue_detail === key.issue_detail
            ? { ...r, status: "Rollforward" }
            : r
        )
      );
      closeModal();
    } catch (e: any) {
      alert(e?.message || "Failed to submit");
    } finally {
      setSaving(false);
    }
  };

  /* ---------- export (only Rollforward + user filters) ---------- */
  const downloadExcel = async () => {
    try {
      const blob = await exportRespondIssues(token, {
        entities: filters.entities,
        checkTypes: filters.checkTypes,
        statuses: ["Rollforward"],
        withWhom: filters.withWhom,
        period: filters.period,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "respond_export.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(e?.message || "Export failed");
    }
  };

  return (
    <div className="rollforward-wrap respond-wrapper">
      <div className="page-title">Rollforward Issues • <span>{currentPeriodLabel}</span></div>
      <div className="subtle">
        {loading
          ? "Loading…"
          : <>Showing <b>{rows.length}</b> {rows.length === 1 ? "issue" : "issues"}</>}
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
                <tr key={`${r.entity}|${r.account_code}|${r.check_type}|${r.issue_detail}|${i}`}>
                  <td>{r.entity}</td>
                  <td>{r.account || r.account_code || ""}</td>
                  <td>{r.check_type}</td>
                  <td>{r.issue_type || ""}</td>
                  <td style={{ whiteSpace: "pre-wrap" }}>{r.issue_detail}</td>
                  <td style={{ whiteSpace: "pre-wrap" }}>{r.corr_exp || ""}</td>
                  <td><span className="pill rf">{r.status || "Rollforward"}</span></td>
                  <td className="text-right">
                    <button className="btn primary" onClick={() => openModal(r)}>View / Update</button>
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
              {/* All Excel columns block */}
              <div>
                <h4>All Excel Columns</h4>
                {renderAllColumns((selectedRow as any)?._excel || selectedRow)}
              </div>

              {/* History + editor */}
              <div>
                <h4>History</h4>
                <ul className="hist-list">
                  {history.map((h, idx) => (
                    <li key={idx} className="bubble">
                      <div className="meta">
                        <b>{h.responder}</b> · {h.status} · {h.last_updated}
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

                <form onSubmit={onSubmit} className="editor">
                  <div className="form-row">
                    <label>Comment</label>
                    <textarea name="response_text" rows={6} />
                  </div>
                  <div className="form-row">
                    <label>Attachment</label>
                    <input name="attachment" type="file" />
                  </div>
                  <div className="actions">
                    <button className="btn primary" disabled={saving} type="submit">Save</button>
                    <button className="btn" type="button" onClick={closeModal}>Cancel</button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .respond-wrapper { position: relative; z-index: 1; padding: 8px 12px 24px; }
        /* watermark always visible */
        .respond-wrapper::before {
          content: ""; position: fixed; inset: 0; pointer-events: none;
          background-image: url("/aquila-watermark.png");
          background-repeat: no-repeat; background-position: 50% 50%;
          background-size: 60vw; opacity: .10; z-index: 0;
        }
        .page-title { font-size: 20px; font-weight: 600; margin: 4px 0 2px; }
        .subtle { color:#6b7280; margin: 0 0 10px; font-size:12px; }
        .topbar { display:flex; justify-content: space-between; align-items:center; margin: 6px 0 10px; }
        .actions { display:flex; align-items:center; gap:8px; }
        .muted { color:#6b7280; font-size:12px; }
        .card { background: rgba(255,255,255,.90); border: 1px solid #eee; border-radius: 10px; }
        .table-scroll { overflow: auto; }
        table.grid { width: 100%; border-collapse: collapse; font-size: 13px; }
        table.grid thead th { text-align: left; background: rgba(250,250,250,.90); border-bottom: 1px solid #eee; padding: 10px; position: sticky; top: 0; z-index: 2; }
        table.grid tbody td { padding: 10px; border-top: 1px solid #f3f4f6; vertical-align: top; background: rgba(255,255,255,.90); }
        .w-160 { width: 160px; }
        .text-right { text-align: right; }
        .empty { color: #6b7280; font-style: italic; }
        .btn { border:1px solid #e5e7eb; background:#fff; color:#111827; padding:6px 10px; border-radius:8px; cursor:pointer; }
        .btn.primary { background:#e47200; color:#fff; border:none; }
        .modal-overlay { position:fixed; inset:0; background:rgba(0,0,0,.25); display:flex; align-items:center; justify-content:center; z-index:1000; }
        .modal { width: min(1100px, 96vw); background:#fff; border-radius:12px; overflow:hidden; z-index:1001; }
        .modal-header { display:flex; align-items:center; justify-content:space-between; padding: 12px 16px; border-bottom:1px solid #eee; }
        .modal-body { overflow:auto; max-height:65vh; padding:12px 16px 16px; display:grid; grid-template-columns: 1.2fr 1fr; gap:16px; }
        @media (max-width: 1100px) { .modal-body { grid-template-columns: 1fr; } }
        .hist-list { list-style:none; padding:0; margin:0; display:grid; gap:10px; }
        .hist-list .meta { font-size:12px; color:#4b5563; display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
        .bubble { background:#f9fafb; border:1px solid #eee; padding:8px; border-radius:8px; white-space: pre-wrap; }
        .editor textarea { width: 100%; border:1px solid #ddd; border-radius:8px; padding:8px; }
        .form-row { display:grid; grid-template-columns:120px 1fr; gap:10px; align-items:center; margin:8px 0; }
        .actions .btn { min-width: 100px; }
        .pill.rf { padding:2px 8px; border-radius:999px; font-size:12px; background:#eef2ff; color:#3730a3; }
        .kv-grid { display:grid; grid-template-columns: 220px 1fr; gap:6px 12px; border:1px solid #eee; border-radius:8px; padding:10px; background:#fafafa; margin-bottom:12px; }
        .kv-key { font-weight:600; color:#374151; white-space: nowrap; }
        .kv-val { white-space: pre-wrap; }
      `}</style>
    </div>
  );
}
