import React, { useEffect, useMemo, useRef, useState } from "react";
import { useFilters } from "../context/FiltersContext";
import {
  getRespondIssues,
  getRespondHistory,
  submitRespond,
  exportRespondIssues,
  notifyEntity,
  type IssueHistory,
  type IssueRow,
} from "../services/api";

/* ---------- render ALL Excel columns ---------- */
function renderAllColumns(row: any) {
  const excel =
    row && typeof row === "object"
      ? row
      : {};

  const entries = Object.entries(excel || {});
  if (!entries.length) return <div className="empty">No data.</div>;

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

type ModalKey = { entity: string; account_code: string; check_type: string; issue_detail: string };

export default function RespondIssues() {
  const token = localStorage.getItem("token") || "";
  const { filters, currentPeriodLabel, lastFileLabel } = useFilters();

  const [allRows, setAllRows] = useState<IssueRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalKey, setModalKey] = useState<ModalKey | null>(null);
  const [selectedRow, setSelectedRow] = useState<IssueRow | null>(null);

  const [history, setHistory] = useState<IssueHistory[]>([]);
  const [saving, setSaving] = useState(false);

  // ---------- Email modal state ----------
  const [mailOpen, setMailOpen] = useState(false);
  const [mailEntity, setMailEntity] = useState<string>("");
  const [mailSubject, setMailSubject] = useState<string>("");
  const [mailBody, setMailBody] = useState<string>("");
  const [mailSending, setMailSending] = useState(false);

  const openMail = (r: IssueRow) => {
    setMailEntity(r.entity);
    setMailSubject(`[Dashboard] ${r.entity} / ${r.check_type} / ${r.account_code || ""}`);
    setMailBody(
      `Hi,\n\n` +
      `Please check the following issue:\n\n` +
      `Entity: ${r.entity}\n` +
      `Account: ${r.account_code || ""}\n` +
      `Check Type: ${r.check_type}\n` +
      `Issue Type: ${r.issue_type || ""}\n` +
      `Issue Detail: ${r.issue_detail || ""}\n\n` +
      `Correction/Explanation: ${r.corr_exp || ""}\n\n` +
      `Thanks.\n`
    );
    setMailOpen(true);
  };

  const closeMail = () => {
    setMailOpen(false);
    setMailEntity("");
    setMailSubject("");
    setMailBody("");
  };

  const escapeHtml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const sendMail = async () => {
    if (!mailEntity) return;
    try {
      setMailSending(true);
      const html = `<pre style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace; white-space: pre-wrap;">${escapeHtml(mailBody)}</pre>`;
      const res = await notifyEntity(mailEntity, { subject: mailSubject, html });
      alert(`${res.message}${res.recipients?.length ? `\nRecipients: ${res.recipients.join(", ")}` : ""}`);
      closeMail();
    } catch (e: any) {
      alert(e?.response?.data?.detail || e?.message || "Failed to send email");
    } finally {
      setMailSending(false);
    }
  };

  /* ---------- column widths & resizer handlers ---------- */
  // Order: [Action, Status, Entity, Account, Check Type, Issue Type, Issue Detail, Correction]
  // Order: [Action, Status, Entity, Account, Check Type, Issue Type, Issue Detail, Correction]
  const defaultWidths = [
    112, // Action  (15% smaller than 132)
    113, // Status  (5% bigger than 108)
    144, // Entity  (15% smaller than 168)  ← unchanged from last step
    90,  // Account (much smaller)          ← unchanged
    132, // Check Type (20% smaller than 165)
    160, // Issue Type                      ← unchanged
    252, // Issue Detail                    ← unchanged
    106, // Correction / Explanation (10% bigger than 96)
  ];
  const [colWidths, setColWidths] = useState<number[]>(defaultWidths);

  const onMouseDownResize = (index: number, e: React.MouseEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = colWidths[index] ?? defaultWidths[index];

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      setColWidths((prev) => {
        const next = [...prev];
        next[index] = Math.max(60, startW + dx);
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

  /* ---------- mirrored horizontal scroll (top rail) ---------- */
  const topRailRef = useRef<HTMLDivElement | null>(null);
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const topInnerRef = useRef<HTMLDivElement | null>(null);
  const syncing = useRef(false);

  useEffect(() => {
    const top = topRailRef.current;
    const wrap = tableWrapRef.current;
    const inner = topInnerRef.current;
    if (!top || !wrap || !inner) return;

    const syncWidth = () => {
      inner.style.width = wrap.scrollWidth + "px";
    };
    syncWidth();

    const onTopScroll = () => {
      if (syncing.current) return;
      syncing.current = true;
      wrap.scrollLeft = top.scrollLeft;
      syncing.current = false;
    };
    const onWrapScroll = () => {
      if (syncing.current) return;
      syncing.current = true;
      top.scrollLeft = wrap.scrollLeft;
      syncing.current = false;
    };

    top.addEventListener("scroll", onTopScroll);
    wrap.addEventListener("scroll", onWrapScroll);

    const ro = new ResizeObserver(syncWidth);
    ro.observe(wrap);

    return () => {
      top.removeEventListener("scroll", onTopScroll);
      wrap.removeEventListener("scroll", onWrapScroll);
      ro.disconnect();
    };
  }, [colWidths, allRows.length]);

  /* ---------- load issues ---------- */
  useEffect(() => {
    let alive = true;
    setLoading(true);

    (async () => {
      const rows = await getRespondIssues(token, {
        entities: filters.entities || [],
        checkTypes: filters.checkTypes || [],
        statuses: filters.statuses || [],
        withWhom: filters.withWhom || [],
        period: filters.period || null,
      });

      if (!alive) return;
      setAllRows(rows);
      setLoading(false);
    })();

    return () => {
      alive = false;
    };
  }, [token, filters.entities, filters.checkTypes, filters.statuses, filters.withWhom, filters.period]);

  /* ---------- derived rows ---------- */
  const rows = useMemo(() => {
    return allRows || [];
  }, [allRows]);

  /* ---------- status pill ---------- */
  const statusPill = (s: string) => {
    const v = (s || "").toLowerCase();
    let cls = "pill";
    if (v.includes("submitted")) cls += " submitted";
    else if (v.includes("completed")) cls += " completed";
    else if (v.includes("send")) cls += " sendback";
    else cls += " open";
    return <span className={cls}>{s || "Open"}</span>;
  };

  /* ---------- modal open/close ---------- */
  const openModal = async (r: IssueRow) => {
    const key: ModalKey = {
      entity: r.entity,
      account_code: r.account_code || "",
      check_type: r.check_type,
      issue_detail: r.issue_detail,
    };
    setModalKey(key);
    setSelectedRow(r);
    setModalOpen(true);

    try {
      const hist = await getRespondHistory(
        token,
        r.entity,
        r.account_code || "",
        r.check_type,
        r.issue_detail,
        r.rowid || undefined
      );
      setHistory(hist || []);
    } catch {
      setHistory([]);
    }

    // reset textarea if exists
    const ta = document.getElementById("ri-comment") as HTMLTextAreaElement | null;
    if (ta) ta.value = "";
  };

  const closeModal = () => {
    setModalOpen(false);
    setModalKey(null);
    setSelectedRow(null);
    setHistory([]);
  };

  /* ---------- submit respond ---------- */
  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedRow) return;

    const form = e.currentTarget;
    const fd = new FormData(form);

    const response_text = String(fd.get("response_text") || "").trim();
    const status = String(fd.get("status") || "Submitted");
    const attachment = (fd.get("attachment") as File) || null;

    if (!response_text) {
      alert("Please add a comment.");
      return;
    }

    setSaving(true);
    try {
      await submitRespond(token, {
        entity: selectedRow.entity,
        account_code: selectedRow.account_code || "",
        check_type: selectedRow.check_type,
        issue_detail: selectedRow.issue_detail,
        response_text,
        status,
        attachment: attachment && attachment.size ? attachment : null,
        rowid: selectedRow.rowid || undefined,
        period: selectedRow.period || undefined,
      });

      // refresh history
      const hist = await getRespondHistory(
        token,
        selectedRow.entity,
        selectedRow.account_code || "",
        selectedRow.check_type,
        selectedRow.issue_detail,
        selectedRow.rowid || undefined
      );
      setHistory(hist || []);

      // refresh list
      const newRows = await getRespondIssues(token, {
        entities: filters.entities || [],
        checkTypes: filters.checkTypes || [],
        statuses: filters.statuses || [],
        withWhom: filters.withWhom || [],
        period: filters.period || null,
      });
      setAllRows(newRows);

      // clear input
      const ta = document.getElementById("ri-comment") as HTMLTextAreaElement | null;
      if (ta) ta.value = "";
      (form.querySelector('input[type="file"]') as HTMLInputElement | null)?.value && ((form.querySelector('input[type="file"]') as HTMLInputElement).value = "");
    } catch (err: any) {
      alert(err?.message || "Submit failed");
    } finally {
      setSaving(false);
    }
  };

  /* ---------- export ---------- */
  const onExport = async () => {
    try {
      const blob = await exportRespondIssues(token, {
        entity: filters.entities || [],
        check_type: filters.checkTypes || [],
        status: filters.statuses || [],
        with_whom: filters.withWhom || [],
        period: filters.period || null,
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `respond_issues_${Date.now()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(e?.message || "Export failed");
    }
  };

  return (
    <div className="respond-wrapper">
      <div className="page-title">
        Respond <span>•</span> Issues
      </div>
      <div className="subtle">
        Period: <b>{currentPeriodLabel || "-"}</b>
        {" · "}
        Last file: <b>{lastFileLabel || "-"}</b>
      </div>

      <div className="topbar">
        <div className="muted">
          {loading ? "Loading…" : `${rows.length} validations`}
        </div>
        <div className="actions">
          <button className="btn" onClick={onExport}>
            Export
          </button>
        </div>
      </div>

      <div className="card">
        {/* Sticky mirrored horizontal scrollbar at top */}
        <div className="hscroll-top">
          <div className="hscroll-rail" ref={topRailRef}>
            <div className="hscroll-inner" ref={topInnerRef} />
          </div>
        </div>

        <div className="table-wrap zoom-wrap" ref={tableWrapRef}>
          <table className="grid">
            <colgroup>
              {colWidths.map((w, i) => (
                <col key={i} style={{ width: w }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {["Action", "Status", "Entity", "Account", "Check Type", "Issue Type", "Issue Detail", "Correction/Explanation"].map(
                  (h, idx) => (
                    <th key={idx}>
                      <div className="th-inner">
                        <span>{h}</span>
                        <span className="resizer" onMouseDown={(e) => onMouseDownResize(idx, e)} />
                      </div>
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.entity}|${r.account_code}|${r.check_type}|${r.issue_detail}|${i}`}>
                  <td className="action-cell">
                    <div className="row" style={{ gap: 8 }}>
                      <button className="btn cta" onClick={() => openModal(r)}>
                        <span className="dot" aria-hidden></span>
                        <span className="cta-label">Respond</span>
                      </button>
                      <button className="btn" onClick={() => openMail(r)} title="Send email">
                        ✉ Email
                      </button>
                    </div>
                  </td>
                  <td className="status-cell">{statusPill(r.status)}</td>
                  <td>{r.entity}</td>
                  <td>{r.account_code || ""}</td>
                  <td>{r.check_type}</td>
                  <td>{r.issue_type}</td>
                  <td className="wrap">{r.issue_detail}</td>
                  <td className="wrap">{r.corr_exp || ""}</td>
                </tr>
              ))}
              {rows.length === 0 && !loading && (
                <tr>
                  <td colSpan={8} className="empty">
                    No validations to show.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && modalKey && selectedRow && (
        <div className="modal-overlay" onClick={closeModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="title">
                {modalKey.entity} • {modalKey.account_code}
              </div>
              <button className="icon-close" onClick={closeModal}>×</button>
            </div>

            <div className="modal-zoom zoom-wrap">
              <div className="modal-body">
                <div className="excel-columns">
                  <h4>All Excel Columns</h4>
                  {renderAllColumns((selectedRow as any)?._excel || selectedRow)}
                </div>
                <div>
                  <h4>History</h4>
                  <ul className="hist-list">
                    {history.map((h, idx) => (
                      <li key={idx} className="bubble">
                        <div className="meta">
                          <b>{h.responder}</b>
                          {h.period && <> . {h.period}</>}
                          {" · "}{h.status}{" . "}{h.last_updated}
                          {h.attachment && (
                            <>
                              {" · "}
                              <a
                                href={`${(import.meta as any).env?.VITE_API_URL || "https://aquilabackend2.azurewebsites.net"}/respond/attachment/${encodeURIComponent(h.attachment)}`}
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
                      <textarea
                        name="response_text"
                        id="ri-comment"
                        rows={8}
                        className="ri-textarea"
                        placeholder="Add your response..."
                      />
                    </div>
                    <div className="form-row">
                      <label>Attachment</label>
                      <input name="attachment" type="file" />
                    </div>
                    <input type="hidden" name="status" value="Submitted" />
                    <div className="actions">
                      <button className="btn cta" disabled={saving} type="submit">Submit</button>
                      <button className="btn" type="button" onClick={closeModal}>Cancel</button>
                    </div>
                  </form>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}

      {mailOpen && mailEntity && (
        <div className="modal-overlay" onClick={closeMail}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="title">Email • {mailEntity}</div>
              <button className="icon-close" onClick={closeMail}>×</button>
            </div>

            <div className="modal-body">
              <div className="form-row">
                <label>Subject</label>
                <input
                  value={mailSubject}
                  onChange={(e) => setMailSubject(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid var(--line)",
                    borderRadius: 10,
                    padding: "10px 12px",
                    background: "#fff",
                  }}
                />
              </div>

              <div className="form-row">
                <label>Body</label>
                <textarea
                  value={mailBody}
                  onChange={(e) => setMailBody(e.target.value)}
                  rows={10}
                  className="ri-textarea"
                  placeholder="Write email..."
                />
              </div>

              <div className="actions" style={{ justifyContent: "flex-end" }}>
                <button className="btn" type="button" onClick={closeMail} disabled={mailSending}>
                  Cancel
                </button>
                <button className="btn cta" type="button" onClick={sendMail} disabled={mailSending || !mailSubject.trim()}>
                  {mailSending ? "Sending…" : "Send"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <style>{`
        :root{
          --bg: #ffffff;
          --card: rgba(255,255,255,.95);
          --muted: #6b7280;
          --line: #e5e7eb;
          --brand: #e47200;
          --ui-scale: 1;        /* IMPORTANT: disable zoom so sticky works */
          --table-header-offset: 28px;  /* keeps the header just below the grey rail */
          --top-rail-h: 28px;     /* height of the grey top scrollbar rail */
          --thead-top: 28px;
        }

        .respond-wrapper { position: relative; z-index: 1; padding: 8px 12px 24px; font-family: Inter, ui-sans-serif, system-ui, sans-serif; color:#111827; }
        .respond-wrapper::before { content: ""; position: fixed; inset: 0; pointer-events: none; background-image: url("/aquila-watermark.png"); background-repeat: no-repeat; background-position: 50% 50%; background-size: 60vw; opacity: 0.20; z-index: 0; }
        .page-title { font-size: 18px; letter-spacing: .2px; font-weight: 700; margin: 4px 0 2px; }
        .page-title span{ color:#374151; font-weight:600; }
        .subtle { color:var(--muted); margin: 0 0 12px; font-size:12px; }
        .topbar { display:flex; justify-content: space-between; align-items:center; margin: 8px 0 12px; }
        .actions { display:flex; align-items:center; gap:8px; }
        .muted { color:var(--muted); font-size:12px; }

        .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 1px 2px rgba(0,0,0,.03); }

        /* Sticky mirrored horizontal scrollbar at top */
        .hscroll-top{
          position: sticky;
          top: 0;
          z-index: 7;
          background: linear-gradient(to bottom, #fff, rgba(255,255,255,0.85));
          padding: 6px 8px 4px;
          border-bottom: 1px solid var(--line);
          border-top-left-radius: 12px;
          border-top-right-radius: 12px;
        }
        .hscroll-rail{ overflow-x: auto; overflow-y: hidden; height: 12px; }
        .hscroll-inner{ height: 1px; } /* width set via JS */

        /* 80% look — Chrome/Edge via zoom; Firefox fallback via transform */
        .zoom-wrap{ zoom: var(--ui-scale); }
        @supports not (zoom: 1) {
          .zoom-wrap{
            transform: scale(var(--ui-scale));
            transform-origin: top left;
            width: calc(100% / var(--ui-scale));
          }
        }

        table.grid { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 14px; table-layout: fixed; }
        table.grid thead th{
          position: sticky;
          top: var(--thead-top);
          z-index: 6;
          background: #f9fafb;
          border-bottom: 1px solid var(--line);
          padding: 10px 10px;
          text-align: left;
          font-weight: 700;
          color: #374151;
        }
        table.grid tbody td{
          border-bottom: 1px solid var(--line);
          padding: 10px 10px;
          vertical-align: top;
          background: rgba(255,255,255,.85);
        }
        .table-wrap{ overflow: auto; max-height: calc(100vh - 220px); border-bottom-left-radius: 12px; border-bottom-right-radius: 12px; }

        .th-inner{ display:flex; align-items:center; justify-content: space-between; gap:8px; }
        .resizer{
          width: 8px;
          cursor: col-resize;
          user-select: none;
          height: 18px;
          border-right: 2px solid transparent;
        }
        .resizer:hover{ border-right: 2px solid #cbd5e1; }

        .action-cell{ white-space: nowrap; }
        .wrap{ white-space: pre-wrap; word-break: break-word; }
        .status-cell{ white-space: nowrap; }

        .btn{
          border: 1px solid var(--line);
          background: #fff;
          border-radius: 999px;
          padding: 8px 12px;
          font-weight: 650;
          font-size: 13px;
          cursor: pointer;
        }
        .btn:hover{ background: #f9fafb; }
        .btn:disabled{ opacity: .6; cursor: not-allowed; }

        .btn.cta{
          border-color: rgba(228,114,0,.25);
          background: rgba(228,114,0,.08);
          color: #7a3e00;
        }
        .btn.cta:hover{ background: rgba(228,114,0,.12); }

        .dot{
          display:inline-block;
          width: 8px; height: 8px;
          border-radius: 999px;
          background: var(--brand);
          margin-right: 6px;
        }
        .cta-label{ position: relative; top: -1px; }

        .pill{
          display:inline-block;
          padding: 4px 10px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 700;
          border: 1px solid var(--line);
          background: #fff;
        }
        .pill.open{ color:#111827; }
        .pill.submitted{ color:#92400e; border-color: rgba(228,114,0,.25); background: rgba(228,114,0,.08); }
        .pill.completed{ color:#065f46; border-color: rgba(16,185,129,.25); background: rgba(16,185,129,.08); }
        .pill.sendback{ color:#1d4ed8; border-color: rgba(59,130,246,.25); background: rgba(59,130,246,.08); }

        .empty{ padding: 24px; color: var(--muted); text-align:center; }

        /* modal */
        .modal-overlay{
          position: fixed;
          inset: 0;
          background: rgba(17,24,39,.45);
          z-index: 999;
          display:flex;
          align-items:center;
          justify-content:center;
          padding: 16px;
        }
        .modal{
          width: min(1100px, 96vw);
          max-height: 92vh;
          overflow: auto;
          background: #fff;
          border-radius: 14px;
          border: 1px solid rgba(229,231,235,.8);
          box-shadow: 0 12px 30px rgba(0,0,0,.25);
        }
        .modal-header{
          display:flex;
          justify-content: space-between;
          align-items:center;
          padding: 12px 14px;
          border-bottom: 1px solid var(--line);
          position: sticky;
          top: 0;
          background: #fff;
          z-index: 3;
        }
        .modal-header .title{
          font-weight: 800;
          font-size: 14px;
        }
        .icon-close{
          border: 1px solid var(--line);
          background: #fff;
          border-radius: 10px;
          width: 34px;
          height: 34px;
          cursor:pointer;
          font-size: 18px;
          line-height: 0;
        }
        .modal-body{
          display:grid;
          grid-template-columns: 1.1fr .9fr;
          gap: 14px;
          padding: 14px;
        }
        .excel-columns h4, .modal-body h4{ margin: 0 0 8px; }
        .kv-grid{
          display:grid;
          grid-template-columns: 1fr 2fr;
          gap: 8px;
          border: 1px solid var(--line);
          border-radius: 12px;
          padding: 10px;
          background: #fafafa;
        }
        .kv{ display: contents; }
        .kv-key{ font-size: 12px; color: #6b7280; }
        .kv-val{ font-size: 12px; color: #111827; white-space: pre-wrap; word-break: break-word; }

        .hist-list{ list-style: none; padding: 0; margin: 0 0 12px; display:flex; flex-direction: column; gap: 8px; }
        .bubble{
          border: 1px solid var(--line);
          background: #fff;
          border-radius: 12px;
          padding: 10px;
        }
        .meta{ color: #6b7280; font-size: 12px; margin-bottom: 4px; }
        .editor{ border-top: 1px solid var(--line); padding-top: 10px; }
        .form-row{ display:flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
        .form-row label{ font-size: 12px; font-weight: 700; color: #374151; }
        .ri-textarea{
          width: 100%;
          border: 1px solid var(--line);
          border-radius: 12px;
          padding: 10px 12px;
          font-size: 13px;
          resize: vertical;
          background: #fff;
        }
      `}</style>
    </div>
  );
}