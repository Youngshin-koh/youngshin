import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// frontend/src/context/FilterPanel.tsx
import { useEffect, useMemo, useRef, useState } from "react";
import { useFilters } from "./FiltersContext";
// Accept a nullable ref to avoid TS complaints in some bundlers
function useOutsideClick(ref, onOutside) {
    useEffect(() => {
        const handler = (e) => {
            if (!ref.current)
                return;
            if (!ref.current.contains(e.target))
                onOutside();
        };
        document.addEventListener("mousedown", handler);
        return () => document.removeEventListener("mousedown", handler);
    }, [ref, onOutside]);
}
function MultiSelect({ label, options, values, onChange, placeholder = "All" }) {
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState("");
    const rootRef = useRef(null);
    useOutsideClick(rootRef, () => setOpen(false));
    const filtered = useMemo(() => {
        const base = Array.isArray(options) ? options : [];
        const lc = q.trim().toLowerCase();
        return lc ? base.filter(o => o.toLowerCase().includes(lc)) : base.slice();
    }, [options, q]);
    const toggle = (val) => {
        if (values.includes(val))
            onChange(values.filter(v => v !== val));
        else
            onChange([...values, val]);
    };
    const removeChip = (val) => onChange(values.filter(v => v !== val));
    const clearAll = () => onChange([]);
    return (_jsxs("div", { className: "field", ref: rootRef, children: [_jsx("div", { className: "label", children: label }), _jsxs("button", { type: "button", className: `selectlike ${open ? "open" : ""}`, onClick: () => setOpen(o => !o), children: [_jsx("div", { className: `chips ${values.length ? "" : "muted"}`, children: values.length === 0 ? (_jsx("span", { children: placeholder })) : (values.map(v => (_jsxs("span", { className: "chip", onClick: e => e.stopPropagation(), children: [_jsx("span", { className: "chip-text", children: v }), _jsx("button", { className: "chip-x", type: "button", onClick: (e) => {
                                        e.stopPropagation();
                                        removeChip(v);
                                    }, "aria-label": `Remove ${v}`, children: "\u00D7" })] }, v)))) }), _jsx("span", { className: "caret", children: "\u25BE" })] }), open && (_jsxs("div", { className: "menu", onClick: e => e.stopPropagation(), children: [_jsxs("div", { className: "menu-top", children: [_jsx("input", { className: "search", placeholder: "Type to filter\u2026", value: q, onChange: (e) => setQ(e.target.value) }), _jsx("div", { className: "spacer" }), _jsx("button", { className: "mini", onClick: clearAll, type: "button", "aria-label": "Clear all selections", title: "Clear", children: "Clear" })] }), _jsxs("div", { className: "menu-list", children: [filtered.map((opt) => {
                                const selected = values.includes(opt);
                                return (_jsxs("div", { className: `row ${selected ? "selected" : ""}`, onClick: () => toggle(opt), role: "option", "aria-selected": selected, children: [_jsx("span", { className: "tick", children: selected ? "✓" : "" }), _jsx("span", { className: "opt-text", children: opt })] }, opt));
                            }), !filtered.length && _jsx("div", { className: "empty", children: "No options" })] })] })), _jsx("style", { children: `
        .field { display: grid; gap: 6px; position: relative; }
        .label { font-size: 13px; color: #374151; }
        .selectlike {
          width: 100%; min-height: 36px; background: #fff;
          display:flex; align-items:center; justify-content:space-between;
          border: 1px solid #e5e7eb; border-radius: 8px; padding: 4px 10px; cursor: pointer;
        }
        .selectlike.open { border-color: #cbd5e1; box-shadow: 0 2px 8px rgba(0,0,0,.04); }
        .chips { display:flex; gap:6px; align-items:center; flex-wrap: wrap; flex:1; text-align:left; }
        .chips.muted { color:#6b7280; }
        .chip {
          display:inline-flex; align-items:center; gap:6px;
          border:1px solid #f59e0b; color:#b45309; background:#fff7ed;
          padding:2px 6px; border-radius: 999px; font-size:12px;
        }
        .chip-x { background: transparent; border: none; cursor: pointer; line-height: 1; font-size: 14px; color:#b45309; }
        .caret { margin-left: 8px; }

        /* DROPDOWN */
        .menu {
          position: absolute; left: 0; right: 0; top: calc(100% + 6px); z-index: 1000; /* raised from 50 */
          background: #fff; border:1px solid #e5e7eb; border-radius: 8px;
          box-shadow: 0 10px 22px rgba(0,0,0,.08);
        }
        /* Keep search+Clear row visible as you scroll; give strong contrast to Clear */
        .menu-top {
          display:flex; gap:8px; align-items:center; border-bottom:1px solid #f3f4f6; padding:8px;
          position: sticky; top: 0; background: #fff; z-index: 1; /* new */
        }
        .search { flex:1; border:1px solid #e5e7eb; border-radius: 8px; padding:6px 8px; min-width: 0; }
        .spacer { flex: 0 0 8px; }
        .mini {
          font-size:12px; padding:6px 10px; /* bigger */
          border:1px solid #cbd5e1; background:#f8fafc; color:#0f172a; /* higher contrast */
          border-radius:6px; cursor:pointer; font-weight:600; box-shadow: 0 1px 0 rgba(0,0,0,.02);
        }
        .mini:hover { background:#eef2ff; border-color:#94a3b8; }
        .mini:focus-visible { outline:2px solid #3b82f6; outline-offset:1px; }

        .menu-list { max-height: 260px; overflow: auto; padding: 6px; display:grid; gap:2px; }
        .row { display:flex; gap:10px; align-items:center; padding:6px 6px; border-radius:6px; cursor:pointer; }
        .row:hover { background:#f9fafb; }
        .tick { width: 16px; text-align:center; color:#16a34a; }
        .row.selected .opt-text { font-weight: 600; }
        .opt-text { font-size: 13px; }
        .empty { padding: 8px; color:#6b7280; font-style: italic; }
      ` })] }));
}
/** ---------- Page Filter Panel (uses MultiSelect) ---------- */
export default function FilterPanel() {
    const { filters, setFilters, resetFilters, entities, checkTypes, statuses, withWhom, periods, currentPeriodLabel } = useFilters();
    // Period options: show "Current (latest)" + all prior months (avoid duplicate)
    const sortedPeriodsDesc = useMemo(() => (periods !== null && periods !== void 0 ? periods : []).slice().sort((a, b) => Date.parse("01-" + b) - Date.parse("01-" + a)), [periods]);
    const latest = sortedPeriodsDesc[0];
    const priorOnly = sortedPeriodsDesc.filter(p => p !== latest);
    return (_jsxs("div", { className: "filter-panel", children: [_jsx("h4", { className: "filter-title", children: "Filters" }), _jsx(MultiSelect, { label: "Entity (multi)", options: entities, values: filters.entities, placeholder: "All entities", onChange: (vals) => setFilters({ ...filters, entities: vals }) }), _jsx(MultiSelect, { label: "Check Type (multi)", options: checkTypes, values: filters.checkTypes, placeholder: "All check types", onChange: (vals) => setFilters({ ...filters, checkTypes: vals }) }), _jsx(MultiSelect, { label: "Status (multi)", options: statuses, values: filters.statuses, placeholder: "All statuses", onChange: (vals) => setFilters({ ...filters, statuses: vals }) }), _jsx(MultiSelect, { label: "With Whom (multi)", options: withWhom, values: filters.withWhom, placeholder: "All", onChange: (vals) => setFilters({ ...filters, withWhom: vals }) }), _jsxs("div", { className: "field", children: [_jsx("div", { className: "label", children: "Period" }), _jsxs("select", { value: filters.period, onChange: (e) => setFilters({ ...filters, period: e.target.value }), children: [_jsxs("option", { value: "Current", children: ["Current (", latest || currentPeriodLabel, ")"] }), priorOnly.map((p) => (_jsx("option", { value: p, children: p }, p)))] })] }), _jsx("div", { className: "actions", children: _jsx("button", { className: "btn", onClick: resetFilters, children: "Clear" }) }), _jsx("style", { children: `
        .filter-panel { display:grid; gap:12px; }
        .filter-title { font-weight:600; margin-bottom:4px; }
        .field .label { font-size:13px; color:#374151; margin-bottom:4px; }
        select { border:1px solid #e5e7eb; border-radius:8px; padding:8px 10px; background:#fff; }
        .actions { display:flex; gap:10px; }
        .btn { border:1px solid #e5e7eb; background:#fff; padding:6px 10px; border-radius:8px; cursor:pointer; }
      ` })] }));
}
