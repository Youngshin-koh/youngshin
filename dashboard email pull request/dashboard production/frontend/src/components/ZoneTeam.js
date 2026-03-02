import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { useFilters } from "../context/FiltersContext";
import { getRespondIssues, getRespondHistory, sendBackIssue, rollforwardIssue, completeIssue, exportRespondIssues, } from "../services/api";
/* ---------- render ALL Excel columns (like Respond tab) ---------- */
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
export default function ZoneControllingTeam() {
    const token = localStorage.getItem("token") || "";
    // Pull lastFileLabel just like Respond tab
    const { filters, currentPeriodLabel, lastFileLabel, loadingMeta } = useFilters();
    const [allRows, setAllRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [open, setOpen] = useState(false);
    const [key, setKey] = useState(null);
    const [selectedRow, setSelectedRow] = useState(null); // for showing _excel
    const [history, setHistory] = useState([]);
    const [saving, setSaving] = useState(false);
    useEffect(() => {
        let alive = true;
        (async () => {
            setLoading(true);
            setError(null);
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
    }, [token, filters.entities, filters.checkTypes, filters.statuses, filters.withWhom, filters.period]);
    // Zone view: Submitted + Complete
    const rows = useMemo(() => allRows.filter(r => {
        const s = (r.status || "").toLowerCase();
        return s === "submitted" || s === "complete";
    }), [allRows]);
    const openModal = async (r) => {
        const k = { entity: r.entity, account_code: r.account_code, check_type: r.check_type, issue_detail: r.issue_detail, _rowid: r._rowid };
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
    const saveAction = async (nextStatus) => {
        var _a;
        if (!key)
            return;
        const txt = document.querySelector("#zct-comment");
        const fileInput = document.querySelector("#zct-file");
        const response_text = ((txt === null || txt === void 0 ? void 0 : txt.value) || "").trim();
        const file = ((_a = fileInput === null || fileInput === void 0 ? void 0 : fileInput.files) === null || _a === void 0 ? void 0 : _a[0]) || null;
        if (!response_text) {
            alert("Please add a brief comment.");
            return;
        }
        try {
            setSaving(true);
            const saved = nextStatus === "Send Back"
                ? await sendBackIssue(token, { entity: key.entity, account_code: key.account_code, check_type: key.check_type, issue_detail: key.issue_detail, response_text, rowid: key._rowid, period: filters.period || "Current" })
                : nextStatus === "Rollforward"
                    ? await rollforwardIssue(token, { entity: key.entity, account_code: key.account_code, check_type: key.check_type, issue_detail: key.issue_detail, response_text, rowid: key._rowid, period: filters.period || "Current" })
                    : await completeIssue(token, { entity: key.entity, account_code: key.account_code, check_type: key.check_type, issue_detail: key.issue_detail, response_text, rowid: key._rowid, period: filters.period || "Current" });
            setHistory(h => [saved, ...h]);
            // Update visible list; zone keeps Submitted/Complete only
            const normalized = nextStatus === "Send Back" ? "Sent Back" : nextStatus;
            setAllRows(old => old.map(r => r.entity === key.entity &&
                r.account_code === key.account_code &&
                r.check_type === key.check_type &&
                r.issue_detail === key.issue_detail
                ? { ...r, status: normalized }
                : r));
            closeModal();
        }
        catch (e) {
            alert((e === null || e === void 0 ? void 0 : e.message) || "Failed to save");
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
        }
        catch (e) {
            alert((e === null || e === void 0 ? void 0 : e.message) || "Export failed");
        }
    };
    const statusPill = (s) => {
        const k = (s || "").toLowerCase();
        const cls = k === "complete" ? "pill complete" :
            k === "submitted" ? "pill zone" :
                k === "sent back" ? "pill back" :
                    k === "rollforward" ? "pill rf" :
                        "pill open";
        return _jsx("span", { className: cls, children: s || "Open" });
    };
    return (_jsxs("div", { className: "zone-wrap respond-wrapper", children: [_jsxs("div", { className: "page-title", children: ["Zone Controlling Team \u2022 ", _jsx("span", { children: currentPeriodLabel })] }), _jsx("div", { className: "subtle", children: loading ? "Loading…" : _jsxs(_Fragment, { children: ["Showing ", _jsx("b", { children: rows.length }), " ", rows.length === 1 ? "issue" : "issues", loadingMeta ? "" : ` • Period: ${currentPeriodLabel}`] }) }), _jsxs("div", { className: "topbar", children: [_jsx("div", {}), _jsxs("div", { className: "actions", children: [lastFileLabel && _jsxs("span", { className: "muted", style: { marginRight: 12 }, children: ["Last refresh: ", lastFileLabel] }), _jsx("button", { className: "btn", onClick: downloadExcel, children: "Download (Excel)" })] })] }), _jsx("div", { className: "card", children: _jsx("div", { className: "table-scroll", children: _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Entity" }), _jsx("th", { children: "Account" }), _jsx("th", { children: "Check Type" }), _jsx("th", { children: "Issue Type" }), _jsx("th", { children: "Issue Detail" }), _jsx("th", { children: "Correction / Explanation" }), _jsx("th", { children: "Status" }), _jsx("th", { className: "w-160" })] }) }), _jsxs("tbody", { children: [rows.map((r, i) => (_jsxs("tr", { children: [_jsx("td", { children: r.entity }), _jsx("td", { children: r.account || r.account_code || "" }), _jsx("td", { children: r.check_type }), _jsx("td", { children: r.issue_type || "" }), _jsx("td", { style: { whiteSpace: "pre-wrap" }, children: r.issue_detail }), _jsx("td", { style: { whiteSpace: "pre-wrap" }, children: r.corr_exp || "" }), _jsx("td", { children: statusPill(r.status) }), _jsx("td", { className: "text-right", children: _jsx("button", { className: "btn primary", onClick: () => openModal(r), children: "View / Decide" }) })] }, `${r.entity}│${r.account_code}│${r.check_type}│${i}`))), rows.length === 0 && !loading && (_jsx("tr", { children: _jsx("td", { colSpan: 8, className: "empty", children: "No validations to show for the selected filters." }) }))] })] }) }) }), open && key && selectedRow && (_jsx("div", { className: "modal-overlay", onClick: closeModal, children: _jsxs("div", { className: "modal", onClick: (e) => e.stopPropagation(), children: [_jsxs("div", { className: "modal-header", children: [_jsxs("div", { className: "title", children: [key.entity, " \u2022 ", key.account_code] }), _jsx("button", { className: "icon-close", onClick: closeModal, children: "\u00D7" })] }), _jsxs("div", { className: "modal-body", children: [_jsxs("div", { children: [_jsx("h4", { children: "All Excel Columns" }), renderAllColumns((selectedRow === null || selectedRow === void 0 ? void 0 : selectedRow._excel) || selectedRow), _jsx("h4", { children: "History" }), _jsxs("ul", { className: "hist-list", children: [history.map((h, idx) => {
                                                    var _a, _b;
                                                    return (_jsxs("li", { className: "bubble", children: [_jsxs("div", { className: "meta", children: [_jsx("b", { children: h.responder }), h.period && _jsxs(_Fragment, { children: [" . ", h.period] }), " . ", h.status, " . ", h.last_updated, h.attachment && (_jsxs(_Fragment, { children: [" · ", _jsx("a", { href: `${((_a = import.meta.env) === null || _a === void 0 ? void 0 : _a.VITE_API_URL) || ((_b = import.meta.env) === null || _b === void 0 ? void 0 : _b.VITE_API_BASE) || "https://aquilabackend2.azurewebsites.net"}/respond/attachment/${encodeURIComponent(h.attachment)}`, target: "_blank", rel: "noreferrer", children: "Attachment" })] }))] }), _jsx("div", { children: h.response })] }, idx));
                                                }), history.length === 0 && _jsx("li", { className: "empty", children: "No history yet." })] })] }), _jsxs("div", { children: [_jsxs("div", { className: "form-row", children: [_jsx("label", { children: "Decision" }), _jsxs("div", { className: "row gap-2", children: [_jsx("button", { className: "btn primary", disabled: saving, onClick: () => saveAction("Complete"), children: "Mark Complete" }), _jsx("button", { className: "btn", disabled: saving, onClick: () => saveAction("Send Back"), children: "Send Back" }), _jsx("button", { className: "btn", disabled: saving, onClick: () => saveAction("Rollforward"), children: "Rollforward" })] })] }), _jsxs("div", { className: "form-row", children: [_jsx("label", { children: "Comment" }), _jsx("textarea", { id: "zct-comment", rows: 6, placeholder: "Add a short comment..." })] }), _jsxs("div", { className: "form-row", children: [_jsx("label", { children: "Attachment" }), _jsx("input", { id: "zct-file", type: "file" })] })] })] })] }) })), _jsx("style", { children: `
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
      ` })] }));
}
