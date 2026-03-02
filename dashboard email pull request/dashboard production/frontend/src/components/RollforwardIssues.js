import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { useFilters } from "../context/FiltersContext";
import { getRespondIssues, getRespondHistory, submitRespond, exportRespondIssues, } from "../services/api";
/* ---------- render ALL Excel columns (same as Respond tab) ---------- */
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
export default function RollforwardIssues() {
    const token = localStorage.getItem("token") || "";
    const { filters, currentPeriodLabel, lastFileLabel } = useFilters();
    const [allRows, setAllRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [open, setOpen] = useState(false);
    const [key, setKey] = useState(null);
    const [selectedRow, setSelectedRow] = useState(null);
    const [history, setHistory] = useState([]);
    const [saving, setSaving] = useState(false);
    /* ---------- load table (server constrained to Rollforward) ---------- */
    useEffect(() => {
        let alive = true;
        (async () => {
            setLoading(true);
            setError(null);
            try {
                const rows = await getRespondIssues(token, {
                    entities: filters.entities,
                    checkTypes: filters.checkTypes,
                    statuses: ["Rollforward"],
                    withWhom: filters.withWhom,
                    period: filters.period,
                });
                if (alive)
                    setAllRows(rows);
            }
            catch (e) {
                if (alive)
                    setError((e === null || e === void 0 ? void 0 : e.message) || "Failed to load issues");
            }
            finally {
                if (alive)
                    setLoading(false);
            }
        })();
        return () => { alive = false; };
    }, [token, filters.entities, filters.checkTypes, filters.withWhom, filters.period]);
    const rows = useMemo(() => allRows.filter(r => (r.status || "").toLowerCase() === "rollforward"), [allRows]);
    /* ---------- open modal ---------- */
    const openModal = async (r) => {
        const k = { entity: r.entity, account_code: r.account_code, check_type: r.check_type, issue_detail: r.issue_detail };
        setKey(k);
        setSelectedRow(r);
        setOpen(true);
        try {
            const h = await getRespondHistory(token, k.entity, k.account_code, k.check_type, k.issue_detail);
            setHistory(Array.isArray(h) ? h : []);
        }
        catch {
            setHistory([]);
        }
    };
    const closeModal = () => { setOpen(false); setKey(null); setSelectedRow(null); setHistory([]); };
    /* ---------- submit response (keeps Rollforward) ---------- */
    const onSubmit = async (e) => {
        e.preventDefault();
        if (!key)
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
                entity: key.entity,
                account_code: key.account_code,
                check_type: key.check_type,
                issue_detail: key.issue_detail,
                response_text,
                status: "Rollforward",
                attachment: file && file.size ? file : null,
                rowid: selectedRow === null || selectedRow === void 0 ? void 0 : selectedRow._rowid,
            });
            setHistory((h) => [saved, ...h]);
            // keep status shown as Rollforward
            setAllRows((list) => list.map(r => r.entity === key.entity &&
                r.account_code === key.account_code &&
                r.check_type === key.check_type &&
                r.issue_detail === key.issue_detail
                ? { ...r, status: "Rollforward" }
                : r));
            closeModal();
        }
        catch (e) {
            alert((e === null || e === void 0 ? void 0 : e.message) || "Failed to submit");
        }
        finally {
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
        }
        catch (e) {
            alert((e === null || e === void 0 ? void 0 : e.message) || "Export failed");
        }
    };
    return (_jsxs("div", { className: "rollforward-wrap respond-wrapper", children: [_jsxs("div", { className: "page-title", children: ["Rollforward Issues \u2022 ", _jsx("span", { children: currentPeriodLabel })] }), _jsx("div", { className: "subtle", children: loading
                    ? "Loading…"
                    : _jsxs(_Fragment, { children: ["Showing ", _jsx("b", { children: rows.length }), " ", rows.length === 1 ? "issue" : "issues"] }) }), _jsxs("div", { className: "topbar", children: [_jsx("div", {}), _jsxs("div", { className: "actions", children: [lastFileLabel && _jsxs("span", { className: "muted", style: { marginRight: 12 }, children: ["Last refresh: ", lastFileLabel] }), _jsx("button", { className: "btn", onClick: downloadExcel, children: "Download (Excel)" })] })] }), _jsx("div", { className: "card", children: _jsx("div", { className: "table-scroll", children: _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Entity" }), _jsx("th", { children: "Account" }), _jsx("th", { children: "Check Type" }), _jsx("th", { children: "Issue Type" }), _jsx("th", { children: "Issue Detail" }), _jsx("th", { children: "Correction / Explanation" }), _jsx("th", { children: "Status" }), _jsx("th", { className: "w-160" })] }) }), _jsxs("tbody", { children: [rows.map((r, i) => (_jsxs("tr", { children: [_jsx("td", { children: r.entity }), _jsx("td", { children: r.account || r.account_code || "" }), _jsx("td", { children: r.check_type }), _jsx("td", { children: r.issue_type || "" }), _jsx("td", { style: { whiteSpace: "pre-wrap" }, children: r.issue_detail }), _jsx("td", { style: { whiteSpace: "pre-wrap" }, children: r.corr_exp || "" }), _jsx("td", { children: _jsx("span", { className: "pill rf", children: r.status || "Rollforward" }) }), _jsx("td", { className: "text-right", children: _jsx("button", { className: "btn primary", onClick: () => openModal(r), children: "View / Update" }) })] }, `${r.entity}|${r.account_code}|${r.check_type}|${r.issue_detail}|${i}`))), rows.length === 0 && !loading && (_jsx("tr", { children: _jsx("td", { colSpan: 8, className: "empty", children: "No validations to show for the selected filters." }) }))] })] }) }) }), open && key && selectedRow && (_jsx("div", { className: "modal-overlay", onClick: closeModal, children: _jsxs("div", { className: "modal", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "modal-header", children: [_jsxs("div", { className: "title", children: [key.entity, " \u2022 ", key.account_code] }), _jsx("button", { className: "icon-close", onClick: closeModal, children: "\u00D7" })] }), _jsxs("div", { className: "modal-body", children: [_jsxs("div", { children: [_jsx("h4", { children: "All Excel Columns" }), renderAllColumns((selectedRow === null || selectedRow === void 0 ? void 0 : selectedRow._excel) || selectedRow)] }), _jsxs("div", { children: [_jsx("h4", { children: "History" }), _jsxs("ul", { className: "hist-list", children: [history.map((h, idx) => {
                                                    var _a, _b;
                                                    return (_jsxs("li", { className: "bubble", children: [_jsxs("div", { className: "meta", children: [_jsx("b", { children: h.responder }), " \u00B7 ", h.status, " \u00B7 ", h.last_updated, h.attachment && (_jsxs(_Fragment, { children: [" · ", _jsx("a", { href: `${((_a = import.meta.env) === null || _a === void 0 ? void 0 : _a.VITE_API_URL) || ((_b = import.meta.env) === null || _b === void 0 ? void 0 : _b.VITE_API_BASE) || "https://aquilabackend2.azurewebsites.net"}/respond/attachment/${encodeURIComponent(h.attachment)}`, target: "_blank", rel: "noreferrer", children: "Attachment" })] }))] }), _jsx("div", { children: h.response })] }, idx));
                                                }), history.length === 0 && _jsx("li", { className: "empty", children: "No history yet." })] }), _jsxs("form", { onSubmit: onSubmit, className: "editor", children: [_jsxs("div", { className: "form-row", children: [_jsx("label", { children: "Comment" }), _jsx("textarea", { name: "response_text", rows: 6 })] }), _jsxs("div", { className: "form-row", children: [_jsx("label", { children: "Attachment" }), _jsx("input", { name: "attachment", type: "file" })] }), _jsxs("div", { className: "actions", children: [_jsx("button", { className: "btn primary", disabled: saving, type: "submit", children: "Save" }), _jsx("button", { className: "btn", type: "button", onClick: closeModal, children: "Cancel" })] })] })] })] })] }) })), _jsx("style", { children: `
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
      ` })] }));
}
