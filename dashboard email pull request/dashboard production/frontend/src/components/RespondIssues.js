import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFilters } from "../context/FiltersContext";
import { getRespondIssues, getRespondHistory, submitRespond, exportRespondIssues, } from "../services/api";
/* ---------- render ALL Excel columns ---------- */
function renderAllColumns(row) {
    var _a, _b;
    const excel = (_b = (_a = row === null || row === void 0 ? void 0 : row._excel) !== null && _a !== void 0 ? _a : row) !== null && _b !== void 0 ? _b : {};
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
        if (ia !== -1 && ib !== -1)
            return ia - ib;
        if (ia !== -1)
            return -1;
        if (ib !== -1)
            return 1;
        return String(a).localeCompare(String(b));
    });
    return (_jsx("div", { className: "kv-grid", children: entries.map(([k, v]) => (_jsxs("div", { className: "kv", children: [_jsx("div", { className: "kv-key", children: String(k) }), _jsx("div", { className: "kv-val", children: v == null ? "" : String(v) })] }, String(k)))) }));
}
export default function RespondIssues() {
    const token = localStorage.getItem("token") || "";
    const { filters, currentPeriodLabel, lastFileLabel } = useFilters();
    const [allRows, setAllRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [modalOpen, setModalOpen] = useState(false);
    const [modalKey, setModalKey] = useState(null);
    const [selectedRow, setSelectedRow] = useState(null);
    const [history, setHistory] = useState([]);
    const [saving, setSaving] = useState(false);
    /* ---------- column widths & resizer handlers ---------- */
    // Order: [Action, Status, Entity, Account, Check Type, Issue Type, Issue Detail, Correction]
    // Order: [Action, Status, Entity, Account, Check Type, Issue Type, Issue Detail, Correction]
    const defaultWidths = [
        112, // Action  (15% smaller than 132)
        113, // Status  (5% bigger than 108)
        144, // Entity  (15% smaller than 168)  ← unchanged from last step
        90, // Account (much smaller)          ← unchanged
        132, // Check Type (20% smaller than 165)
        160, // Issue Type                      ← unchanged
        252, // Issue Detail                    ← unchanged
        106, // Correction / Explanation (10% bigger than 96)
    ];
    const [colWidths, setColWidths] = useState(defaultWidths);
    const onMouseDownResize = (index, e) => {
        var _a;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startW = (_a = colWidths[index]) !== null && _a !== void 0 ? _a : defaultWidths[index];
        const onMove = (ev) => {
            const dx = ev.clientX - startX;
            setColWidths((prev) => {
                const next = prev.slice();
                next[index] = Math.min(900, Math.max(80, startW + dx));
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
    /* ---------- load table ---------- */
    useEffect(() => {
        let alive = true;
        (async () => {
            setAllRows([]);
            setLoading(true);
            try {
                const rows = await getRespondIssues(token, {
                    entities: filters.entities,
                    checkTypes: filters.checkTypes,
                    statuses: filters.statuses,
                    withWhom: filters.withWhom,
                    period: filters.period,
                });
                if (alive)
                    setAllRows(rows);
            }
            finally {
                if (alive)
                    setLoading(false);
            }
        })();
        return () => {
            alive = false;
        };
    }, [token, filters.entities, filters.checkTypes, filters.statuses, filters.withWhom, filters.period]);
    const rows = useMemo(() => {
        return allRows.filter((r) => {
            const s = (r.status || "").toLowerCase();
            return s !== "submitted" && s !== "complete";
        });
    }, [allRows]);
    /* ---------- open modal & load history ---------- */
    const openModal = async (r) => {
        const k = {
            entity: r.entity,
            account_code: r.account_code,
            check_type: r.check_type,
            issue_detail: r.issue_detail,
        };
        setModalKey(k);
        setSelectedRow(r);
        setModalOpen(true);
        try {
            const h = await getRespondHistory(token, k.entity, k.account_code, k.check_type, k.issue_detail);
            setHistory(Array.isArray(h) ? h : []);
        }
        catch {
            setHistory([]);
        }
    };
    const closeModal = () => {
        setModalOpen(false);
        setModalKey(null);
        setSelectedRow(null);
        setHistory([]);
    };
    /* ---------- submit response ---------- */
    const onSubmit = async (e) => {
        e.preventDefault();
        if (!modalKey)
            return;
        const fd = new FormData(e.currentTarget);
        const response_text = String(fd.get("response_text") || "").trim();
        const file = fd.get("attachment") || null;
        if (!response_text) {
            alert("Response text is required");
            return;
        }
        try {
            setSaving(true);
            const saved = await submitRespond(token, {
                entity: modalKey.entity,
                account_code: modalKey.account_code,
                check_type: modalKey.check_type,
                issue_detail: modalKey.issue_detail,
                response_text,
                status: "Submitted",
                attachment: file && file.size ? file : null,
                rowid: selectedRow === null || selectedRow === void 0 ? void 0 : selectedRow._rowid,
                period: filters.period || "Current",
            });
            setHistory((h) => [saved, ...h]);
            setAllRows((list) => list.filter((r) => !(r.entity === modalKey.entity &&
                r.account_code === modalKey.account_code &&
                r.check_type === modalKey.check_type &&
                r.issue_detail === modalKey.issue_detail)));
            closeModal();
        }
        catch (e) {
            alert((e === null || e === void 0 ? void 0 : e.message) || "Failed to submit");
        }
        finally {
            setSaving(false);
        }
    };
    const downloadExcel = async () => {
        try {
            const blob = await exportRespondIssues(token, {
                entities: filters.entities,
                checkTypes: filters.checkTypes,
                statuses: filters.statuses,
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
        }
        catch (e) {
            alert((e === null || e === void 0 ? void 0 : e.message) || "Export failed");
        }
    };
    const statusPill = (s) => {
        const label = s || "Open";
        const k = label.toLowerCase();
        const cls = k === "complete"
            ? "pill complete"
            : k === "submitted"
                ? "pill zone"
                : k === "sent back"
                    ? "pill back"
                    : k === "rollforward"
                        ? "pill rf"
                        : "pill open";
        return _jsx("span", { className: cls, children: label });
    };
    /* ---------- top/bottom horizontal scrollbar sync ---------- */
    const topScrollRef = useRef(null);
    const topInnerRef = useRef(null);
    const bodyScrollRef = useRef(null);
    useEffect(() => {
        const body = bodyScrollRef.current;
        const top = topScrollRef.current;
        const topInner = topInnerRef.current;
        if (!body || !top || !topInner)
            return;
        const setWidths = () => {
            topInner.style.width = `${body.scrollWidth}px`;
        };
        setWidths();
        let syncing = false;
        const onBodyScroll = () => {
            if (syncing)
                return;
            syncing = true;
            if (top.scrollLeft !== body.scrollLeft)
                top.scrollLeft = body.scrollLeft;
            syncing = false;
        };
        const onTopScroll = () => {
            if (syncing)
                return;
            syncing = true;
            if (body.scrollLeft !== top.scrollLeft)
                body.scrollLeft = top.scrollLeft;
            syncing = false;
        };
        body.addEventListener("scroll", onBodyScroll, { passive: true });
        top.addEventListener("scroll", onTopScroll, { passive: true });
        window.addEventListener("resize", setWidths);
        return () => {
            body.removeEventListener("scroll", onBodyScroll);
            top.removeEventListener("scroll", onTopScroll);
            window.removeEventListener("resize", setWidths);
        };
    }, [rows, colWidths]);
    return (_jsxs("div", { className: "respond-wrapper", children: [_jsxs("div", { className: "page-title", children: ["Respond to Issues \u2022 ", _jsx("span", { children: currentPeriodLabel })] }), _jsx("div", { className: "subtle", children: loading ? "Loading…" : (_jsxs(_Fragment, { children: ["Showing ", _jsx("b", { children: rows.length }), " ", rows.length === 1 ? "issue" : "issues"] })) }), _jsxs("div", { className: "topbar", children: [_jsx("div", {}), _jsxs("div", { className: "actions", children: [lastFileLabel && _jsxs("span", { className: "muted", style: { marginRight: 12 }, children: ["Last refresh: ", lastFileLabel] }), _jsxs("button", { className: "btn ghost", onClick: downloadExcel, children: [_jsx("span", { className: "ico", "aria-hidden": true, children: "\u2B07" }), _jsx("span", { children: "Download" })] })] })] }), _jsxs("div", { className: "card", children: [_jsx("div", { className: "hscroll-top", children: _jsx("div", { className: "hscroll-rail", ref: topScrollRef, children: _jsx("div", { ref: topInnerRef, className: "hscroll-inner" }) }) }), _jsx("div", { className: "zoom-wrap", children: _jsx("div", { className: "table-scroll", ref: bodyScrollRef, children: _jsxs("table", { className: "grid sticky-head", children: [_jsx("colgroup", { children: colWidths.map((w, i) => (_jsx("col", { style: { width: `${w}px` } }, i))) }), _jsx("thead", { children: _jsxs("tr", { children: [_jsxs("th", { children: ["Action", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onMouseDownResize(0, e) })] }), _jsxs("th", { children: ["Status", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onMouseDownResize(1, e) })] }), _jsxs("th", { children: ["Entity", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onMouseDownResize(2, e) })] }), _jsxs("th", { children: ["Account", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onMouseDownResize(3, e) })] }), _jsxs("th", { children: ["Check Type", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onMouseDownResize(4, e) })] }), _jsxs("th", { children: ["Issue Type", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onMouseDownResize(5, e) })] }), _jsxs("th", { children: ["Issue Detail", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onMouseDownResize(6, e) })] }), _jsxs("th", { className: "wrap-header", children: ["Correction / Explanation", _jsx("span", { className: "col-resizer", onMouseDown: (e) => onMouseDownResize(7, e) })] })] }) }), _jsxs("tbody", { children: [rows.map((r, i) => (_jsxs("tr", { children: [_jsx("td", { className: "action-cell", children: _jsxs("button", { className: "btn cta", onClick: () => openModal(r), children: [_jsx("span", { className: "dot", "aria-hidden": true }), _jsx("span", { className: "cta-label", children: "Respond" })] }) }), _jsx("td", { className: "status-cell", children: statusPill(r.status) }), _jsx("td", { children: r.entity }), _jsx("td", { children: r.account_code || "" }), _jsx("td", { children: r.check_type }), _jsx("td", { children: r.issue_type }), _jsx("td", { className: "wrap", children: r.issue_detail }), _jsx("td", { className: "wrap", children: r.corr_exp || "" })] }, `${r.entity}|${r.account_code}|${r.check_type}|${r.issue_detail}|${i}`))), rows.length === 0 && !loading && (_jsx("tr", { children: _jsx("td", { colSpan: 8, className: "empty", children: "No validations to show." }) }))] })] }) }) })] }), modalOpen && modalKey && selectedRow && (_jsx("div", { className: "modal-overlay", onClick: closeModal, children: _jsxs("div", { className: "modal", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "modal-header", children: [_jsxs("div", { className: "title", children: [modalKey.entity, " \u2022 ", modalKey.account_code] }), _jsx("button", { className: "icon-close", onClick: closeModal, children: "\u00D7" })] }), _jsx("div", { className: "modal-zoom zoom-wrap", children: _jsxs("div", { className: "modal-body", children: [_jsxs("div", { className: "excel-columns", children: [_jsx("h4", { children: "All Excel Columns" }), renderAllColumns((selectedRow === null || selectedRow === void 0 ? void 0 : selectedRow._excel) || selectedRow)] }), _jsxs("div", { children: [_jsx("h4", { children: "History" }), _jsxs("ul", { className: "hist-list", children: [history.map((h, idx) => {
                                                        var _a;
                                                        return (_jsxs("li", { className: "bubble", children: [_jsxs("div", { className: "meta", children: [_jsx("b", { children: h.responder }), h.period && _jsxs(_Fragment, { children: [" . ", h.period] }), " · ", h.status, " . ", h.last_updated, h.attachment && (_jsxs(_Fragment, { children: [" · ", _jsx("a", { href: `${((_a = import.meta.env) === null || _a === void 0 ? void 0 : _a.VITE_API_URL) || "https://aquilabackend2.azurewebsites.net"}/respond/attachment/${encodeURIComponent(h.attachment)}`, target: "_blank", rel: "noreferrer", children: "Attachment" })] }))] }), _jsx("div", { children: h.response })] }, idx));
                                                    }), history.length === 0 && _jsx("li", { className: "empty", children: "No history yet." })] }), _jsxs("form", { onSubmit: onSubmit, className: "editor", children: [_jsxs("div", { className: "form-row", children: [_jsx("label", { children: "Comment" }), _jsx("textarea", { name: "response_text", id: "ri-comment", rows: 8, className: "ri-textarea", placeholder: "Add your response..." })] }), _jsxs("div", { className: "form-row", children: [_jsx("label", { children: "Attachment" }), _jsx("input", { name: "attachment", type: "file" })] }), _jsx("input", { type: "hidden", name: "status", value: "Submitted" }), _jsxs("div", { className: "actions", children: [_jsx("button", { className: "btn cta", disabled: saving, type: "submit", children: "Submit" }), _jsx("button", { className: "btn", type: "button", onClick: closeModal, children: "Cancel" })] })] })] })] }) })] }) })), _jsx("style", { children: `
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
          top: 28px;    /* sits below the grey rail */
          z-index: 6;               /* under the rail (7) but above body rows */
          text-align: left;
          background: #fff;         /* solid so it never blends with rows */
          border-bottom: 1px solid var(--line);
          padding: 10px 12px;
          white-space: nowrap;
          font-weight: 700;
          color:#111827;
        }

        /* allow wrap on header for Correction/Explanation only */
        .wrap-header{ white-space: normal !important; line-height: 1.2; overflow-wrap: anywhere; hyphens: auto; }

        table.grid tbody td{ padding: 10px 12px; border-top: 1px solid #f3f4f6; vertical-align: top; background: transparent; white-space: normal !important; word-break: break-word; }
        table.grid tbody tr:nth-child(odd) td{ background: #fcfcfd; }

        .wrap{ white-space: pre-wrap; }
        .text-right { text-align: right; }
        .empty { color: var(--muted); font-style: italic; padding: 24px; text-align:center; }

        /* Column resizer */
        th{ position: relative; }
        .col-resizer{
          position:absolute; right:0; top:0; width:8px; height:100%;
          cursor:col-resize; user-select:none; background: rgba(0,0,0,.10);
          opacity:0; transition: opacity .12s;
        }
        th:hover .col-resizer{ opacity:.5; }

        /* Buttons */
        .btn{ border:1px solid var(--line); background:#fff; color:#111827; padding:6px 10px; border-radius:10px; cursor:pointer; font-weight:600; line-height:1; display:inline-flex; align-items:center; gap:8px; transition: box-shadow .15s, transform .02s, background .2s; }
        .btn:hover{ box-shadow: 0 1px 6px rgba(0,0,0,.08); }
        .btn:active{ transform: translateY(1px); }
        .btn.ghost{ background:#fff; }
        .btn.cta{ background: linear-gradient(180deg, #ff8a1a, var(--brand)); color:#fff; border: none; }
        .btn.cta:hover{ filter: brightness(0.98); }
        .btn .ico{ font-size:14px; line-height:1; }
        .action-cell .btn.cta{ padding:6px 12px; }
        .action-cell .dot{ width:8px; height:8px; border-radius:999px; background:#fff; box-shadow: 0 0 0 2px rgba(255,255,255,.5) inset; }
        .action-cell .cta-label{ white-space: nowrap; } /* keep 'Respond' on one line */

        .status-cell{ white-space: nowrap; }
        .pill { padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700; letter-spacing:.2px; display:inline-block; border:1px solid transparent; }
        .pill.open { background:#fffbeb; color:#92400e; border-color:#fde68a; }
        .pill.back { background:#fef3f2; color:#b42318; border-color:#fecaca; }
        .pill.rf { background:#eef2ff; color:#3730a3; border-color:#c7d2fe; }
        .pill.zone { background:#eff6ff; color:#1e40af; border-color:#bfdbfe; }
        .pill.complete { background:#ecfdf5; color:#047857; border-color:#a7f3d0; }

        /* Modal */
        .modal-overlay { position:fixed; inset:0; background:rgba(0,0,0,.35); display:flex; align-items:center; justify-content:center; z-index:1000; backdrop-filter: blur(1px); }
        .modal { width: min(1100px, 96vw); background:#fff; border-radius:14px; overflow:hidden; box-shadow: 0 20px 60px rgba(0,0,0,.20); }
        .modal-header { display:grid; grid-template-columns: 1fr auto; align-items:center; gap:12px; padding: 14px 16px; border-bottom:1px solid var(--line); }
        .modal-header .title { font-weight:700; letter-spacing:.2px; }
        .icon-close{ appearance:none; background:#fff; border:1px solid var(--line); width:32px; height:32px; border-radius:10px; cursor:pointer; font-size:18px; line-height:1; display:grid; place-items:center; }
        .icon-close:hover{ -shadow: 0 1px 8px rgba(0,0,0,.08); }

        /* Modal content (scaled like table) */
        .modal-zoom { padding: 0 0 2px; }
        .modal-body { overflow:auto; max-height:65vh; padding:14px 16px 16px; display:grid; grid-template-columns: 1.1fr 1fr; gap:16px; }
        @media (max-width: 1100px) { .modal-body { grid-template-columns: 1fr; } }

        /* Key-Value grid */
        .kv-grid { display:grid; grid-template-columns: 220px 1fr; gap:6px 12px; border:1px solid var(--line); border-radius:10px; padding:10px; background:#fafafa; margin-bottom:12px; }
        .kv-key { font-weight:700; color:#374151; white-space: nowrap; }
        .kv-val { white-space: pre-wrap; }'

        /* Respond editor: larger comment box (aligned with Zone Team) */
        .ri-textarea {
          width: 100%;
          border: 1px solid var(--line);
          border-radius: 10px;
          padding: 10px 12px;
          resize: vertical;
          min-height: 200px;       /* comfy default height */
          line-height: 1.4;
          background: #fff;
          max-height: none !important;
        }

        /* give it extra room on taller screens */
        @media (min-height: 820px) {
          .ri-textarea { min-height: 260px; }
        }

        /* small form spacing nicety (optional, keeps your layout intact) */
        .editor .form-row { display: grid; gap: 6px; margin: 10px 0; }
        .editor label { font-weight: 600; color: #374151; }
        /* Respond page: draw watermark above content so it stays visible */
        .respond-wrapper::before { 
          z-index: 5;       /* above rows/cards */
          opacity: 0.20;    /* faint; adjust 0.04–0.08 to taste */
          pointer-events: none;
        }

      ` })] }));
}
