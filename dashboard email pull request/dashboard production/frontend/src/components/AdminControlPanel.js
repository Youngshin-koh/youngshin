import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import api from "../services/api";
/* ========================================================================== */
export default function AdminControlPanel() {
    const [activeTab, setActiveTab] = useState("users");
    const [meta, setMeta] = useState(null);
    const [groups, setGroups] = useState(null);
    const [userList, setUserList] = useState([]);
    const [pending, setPending] = useState([]);
    const [audit, setAudit] = useState([]);
    const [busy, setBusy] = useState(false);
    const [selfEmail, setSelfEmail] = useState("");
    useEffect(() => {
        api
            .get("/auth/me")
            .then(({ data }) => setSelfEmail(((data === null || data === void 0 ? void 0 : data.email) || "").toLowerCase()))
            .catch(() => { });
    }, []);
    // confirmations banner
    const [notice, setNotice] = useState(null);
    const flashTimer = useRef(null);
    const flash = useCallback((msg) => {
        setNotice(msg);
        if (flashTimer.current)
            window.clearTimeout(flashTimer.current);
        flashTimer.current = window.setTimeout(() => setNotice(null), 6000); // longer for temp password
    }, []);
    // data loaders
    const fetchMeta = useCallback(async () => {
        const { data: m } = await api.get("/admin/meta");
        setMeta(m);
    }, []);
    const fetchUsers = useCallback(async () => {
        const { data } = await api.get("/admin/users");
        setUserList(data);
    }, []);
    const fetchPending = useCallback(async () => {
        const { data } = await api.get("/admin/pending");
        setPending(data);
    }, []);
    const fetchAudit = useCallback(async () => {
        const { data } = await api.get("/admin/audit");
        setAudit(data);
    }, []);
    const fetchGroups = useCallback(async () => {
        const { data } = await api.get("/admin/groups");
        setGroups(data);
    }, []);
    // initial load
    useEffect(() => {
        (async () => {
            const results = await Promise.all([fetchMeta(), fetchUsers(), fetchPending(), fetchAudit(), fetchGroups()]
                .map(p => p.then(() => true).catch(() => false)));
            const failed = results.filter(ok => !ok).length;
            if (failed)
                flash(`Some admin data failed to load (${failed}). Check your login/permissions.`);
        })();
        return () => { if (flashTimer.current)
            window.clearTimeout(flashTimer.current); };
    }, [fetchMeta, fetchUsers, fetchPending, fetchAudit, fetchGroups, flash]);
    // Users tab form state (controlled)
    const [newEmail, setNewEmail] = useState("");
    const [newFirstName, setNewFirstName] = useState("");
    const [newLastName, setNewLastName] = useState("");
    const [newRole, setNewRole] = useState("Entity Controller");
    const roles = (meta === null || meta === void 0 ? void 0 : meta.roles) || [];
    const superAdminEmail = ((meta === null || meta === void 0 ? void 0 : meta.super_admin) || "").toLowerCase();
    const emailExists = useMemo(() => userList.some((u) => u.email.toLowerCase() === newEmail.trim().toLowerCase()), [userList, newEmail]);
    const canEditRow = useCallback((u) => u.email.toLowerCase() !== superAdminEmail, [superAdminEmail]);
    // --- SharePoint sync controls ---
    const [periodInput, setPeriodInput] = useState("");
    const syncPeriod = useCallback(async () => {
        const p = periodInput.trim();
        if (!p)
            return flash("Enter a period like Jul-25 or Aug-25");
        try {
            const { data: j } = await api.post("/admin/sharepoint/sync", null, { params: { period: p } });
            flash(`Synced ${p} (${((j === null || j === void 0 ? void 0 : j.downloaded) || []).length} file(s))`);
            await Promise.all([fetchMeta(), fetchUsers(), fetchPending(), fetchAudit(), fetchGroups()]);
        }
        catch (e) {
            flash((e === null || e === void 0 ? void 0 : e.message) || "Sync failed");
        }
    }, [periodInput, flash, fetchMeta, fetchUsers, fetchPending, fetchAudit, fetchGroups]);
    const syncLatest = useCallback(async () => {
        try {
            const { data: j } = await api.post("/admin/sharepoint/sync-latest");
            flash(`Synced latest: ${(j === null || j === void 0 ? void 0 : j.period) || "(unknown)"} (${((j === null || j === void 0 ? void 0 : j.downloaded) || []).length} file(s))`);
            await Promise.all([fetchMeta(), fetchUsers(), fetchPending(), fetchAudit(), fetchGroups()]);
        }
        catch (e) {
            flash((e === null || e === void 0 ? void 0 : e.message) || "Sync latest failed");
        }
    }, [flash, fetchMeta, fetchUsers, fetchPending, fetchAudit, fetchGroups]);
    const syncEntities = useCallback(async () => {
        try {
            await api.post("/admin/sync/entities");
            flash("Entities.xlsx synced successfully.");
            await Promise.all([fetchMeta(), fetchUsers(), fetchPending(), fetchAudit(), fetchGroups()]);
        }
        catch (e) {
            flash((e === null || e === void 0 ? void 0 : e.message) || "Sync Entities failed");
        }
    }, [flash, fetchMeta, fetchUsers, fetchPending, fetchAudit, fetchGroups]);
    // Actions (users / approvals / audit)
    const propose = useCallback(async (body) => {
        setBusy(true);
        try {
            const payload = { ...body.payload };
            if (!payload.email && body.target_email)
                payload.email = body.target_email;
            const { data: item } = await api.post("/admin/users/propose", {
                action: body.action,
                payload,
            });
            const isAuto = (item === null || item === void 0 ? void 0 : item.status) === "approved" || !!(item === null || item === void 0 ? void 0 : item.approved_at) || /auto-approve/i.test((item === null || item === void 0 ? void 0 : item.message) || "");
            if (item === null || item === void 0 ? void 0 : item.temp_password) {
                flash(`${item.message || (isAuto ? "Applied" : "Submitted")}  |  Temp password: ${item.temp_password}`);
            }
            else if (isAuto) {
                flash(item.message || "Applied");
            }
            else {
                flash(item.message || "Submitted for approval");
            }
            if (/create|update|delete|change_role|reset_password/i.test(body.action)) {
                await Promise.all([fetchUsers(), fetchAudit()]);
            }
            if (/^create(_user)?$/.test(body.action)) {
                setNewEmail("");
                setNewFirstName("");
                setNewLastName("");
            }
            if (!isAuto && (item === null || item === void 0 ? void 0 : item.id) && (item.status || "pending") === "pending") {
                setPending(p => [...p, item]);
            }
        }
        catch (e) {
            flash((e === null || e === void 0 ? void 0 : e.message) || "Action failed");
        }
        finally {
            setBusy(false);
        }
    }, [flash, fetchUsers, fetchAudit]);
    const decide = useCallback(async (id, approve) => {
        setBusy(true);
        try {
            const { data } = await api.post("/admin/pending/decide", { id, approve });
            if (data === null || data === void 0 ? void 0 : data.temp_password) {
                flash(`${data.message || "Approved"}  |  Temp password: ${data.temp_password}`);
            }
            else {
                flash(data.message || (approve ? "Approved" : "Rejected"));
            }
            setPending(p => p.filter(x => x.id !== id));
            await Promise.all([fetchUsers(), fetchAudit()]);
        }
        catch (e) {
            flash((e === null || e === void 0 ? void 0 : e.message) || "Decision failed");
        }
        finally {
            setBusy(false);
        }
    }, [flash, fetchUsers, fetchAudit]);
    const exportAudit = useCallback(async (format) => {
        try {
            const { data: blob } = await api.get("/admin/audit/export", {
                params: { format },
                responseType: "blob",
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `admin_audit.${format}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            flash(`Downloaded ${format.toUpperCase()}`);
        }
        catch (e) {
            flash((e === null || e === void 0 ? void 0 : e.message) || "Export failed");
        }
    }, [flash]);
    return (_jsxs("div", { children: [notice && (_jsx("div", { className: "card", style: { background: "#ecfeff", borderColor: "#22d3ee", marginBottom: 8 }, children: notice })), _jsxs("div", { className: "tabs mb-2", children: [_jsx("button", { className: `tab ${activeTab === "users" ? "active" : ""}`, onClick: () => setActiveTab("users"), children: _jsx("span", { className: "btn-label", children: "Users" }) }), _jsx("button", { className: `tab ${activeTab === "rights" ? "active" : ""}`, onClick: () => setActiveTab("rights"), children: _jsx("span", { className: "btn-label", children: "Access Rights" }) }), _jsx("button", { className: `tab ${activeTab === "view" ? "active" : ""}`, onClick: () => setActiveTab("view"), children: _jsx("span", { className: "btn-label", children: "View Access Rights" }) }), _jsx("button", { className: `tab ${activeTab === "approvals" ? "active" : ""}`, onClick: () => setActiveTab("approvals"), children: _jsx("span", { className: "btn-label", children: "Approvals" }) }), _jsx("button", { className: `tab ${activeTab === "audit" ? "active" : ""}`, onClick: () => setActiveTab("audit"), children: _jsx("span", { className: "btn-label", children: "Audit Log" }) })] }), _jsx("div", { className: "card mb-2", children: _jsxs("div", { className: "row wrap", style: { gap: 10, alignItems: "center" }, children: [_jsx("strong", { children: "SharePoint Sync" }), _jsx("input", { placeholder: "Enter period e.g. Aug-25", value: periodInput, onChange: (e) => setPeriodInput(e.target.value) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: syncPeriod, children: _jsx("span", { className: "btn-label", children: "Sync Period" }) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: syncLatest, children: _jsx("span", { className: "btn-label", children: "Sync Latest" }) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: syncEntities, children: _jsx("span", { className: "btn-label", children: "Sync Entities" }) })] }) }), activeTab === "users" && (_jsx(UsersTab, { meta: meta, userList: userList, emailExists: emailExists, busy: busy, newEmail: newEmail, newFirstName: newFirstName, newLastName: newLastName, newRole: newRole, setNewEmail: setNewEmail, setNewFirstName: setNewFirstName, setNewLastName: setNewLastName, setNewRole: setNewRole, propose: propose, canEditRow: canEditRow })), activeTab === "rights" && (_jsx(RightsTab, { meta: meta, userList: userList, groups: groups, busy: busy, propose: propose, flash: flash, refreshGroups: fetchGroups })), activeTab === "view" && _jsx(ViewRightsTab, { meta: meta }), activeTab === "approvals" && (_jsx(ApprovalsTab, { pending: pending, busy: busy, decide: decide, selfEmail: selfEmail })), activeTab === "audit" && _jsx(AuditTab, { audit: audit, exportAudit: exportAudit }), _jsx("style", { children: `
        .tabs { display:flex; gap:8px; }
        .tab { border:1px solid #e5e7eb; background:#fff; padding:6px 10px; border-radius:8px; cursor:pointer; }
        .tab.active { background:#f3f4f6; }
        .panel h3 { margin: 6px 0 10px; }
        .row { display:flex; align-items:center; gap:8px; }
        .row.wrap { flex-wrap: wrap; }
        .mb-2 { margin-bottom: 8px; }
        .mb-3 { margin-bottom: 12px; }
        .pill.warn { margin-left: 8px; font-size: 12px; background: #fef3c7; color: #92400e; padding: 4px 8px; border-radius: 999px; border: 1px solid #fde68a; }
        .card { background:#fff; border:1px solid #eee; border-radius:10px; padding:8px; }
        .grid { width:100%; border-collapse:collapse; font-size:13px; }
        .grid th { text-align:left; background:#fafafa; border-bottom:1px solid #eee; padding:8px; }
        .grid td { border-top:1px solid #f3f4f6; padding:8px; vertical-align:top; }
        .w-220 { width: 220px; }
        .text-right { text-align:right; }
        .btn { border:1px solid #e5e7eb; background:#fff; padding:6px 10px; border-radius:8px; cursor:pointer; }
        .btn.same { min-width:120px; display:inline-flex; justify-content:center; }
        .btn.primary { background:#e47200; color:#fff; border:none; }
        .btn.danger { background:#fee2e2; color:#991b1b; }
        .empty { color:#6b7280; font-style:italic; }
        input, select, textarea { border:1px solid #e5e7eb; border-radius:8px; padding:6px 8px; }
        .muted { color:#6b7280; }
        .ms { position: relative; display: inline-block; min-width: 320px; }
        .ms-label { font-weight: 600; margin-bottom: 6px; }
        .ms-trigger {
          width: 100%; text-align: left; border: 1px solid #e5e7eb; background: #fff;
          padding: 6px 10px; border-radius: 8px; cursor: pointer;
        }
        .ms-caret { float: right; opacity: 0.6; }
        .ms-pop {
          position: absolute; z-index: 40; background: #fff; border: 1px solid #e5e7eb;
          border-radius: 10px; margin-top: 4px; width: 100%; box-shadow: 0 8px 24px rgba(0,0,0,.08);
        }
        .ms-top { padding: 8px; border-bottom: 1px solid #f3f4f6; }
        .ms-search { width: 100%; border:1px solid #e5e7eb; border-radius:8px; padding:6px 8px; }
        .ms-actions { display:flex; gap:8px; margin-top:6px; }
        .ms-actions button { border:1px solid #e5e7eb; background:#fff; padding:4px 8px; border-radius:8px; cursor:pointer; }
        .ms-list { max-height: 260px; overflow:auto; padding: 6px 8px; }
        .ms-row { display:flex; gap:8px; align-items:center; padding:4px 2px; cursor:pointer; }
        .ms-empty { color:#6b7280; font-style: italic; padding: 12px; }

        /* --- FINAL OVERRIDES FOR BUTTON TEXT (fixes blank labels) --- */
        .btn, .btn * {
          color: #111827 !important;
          -webkit-text-fill-color: #111827 !important;
          font-size: 14px !important;
          line-height: 1.25 !important;
          text-indent: 0 !important;
          letter-spacing: normal !important;
          opacity: 1 !important;
        }
        .btn.primary, .btn.primary * {
          color: #ffffff !important;
          -webkit-text-fill-color: #ffffff !important;
        }
        .btn.danger, .btn.danger * {
          color: #991b1b !important;
          -webkit-text-fill-color: #991b1b !important;
        }
        button.btn {
          appearance: button !important;
          background-image: none !important;
          filter: none !important;
          color: inherit !important;
          font: inherit !important;
        }
        .btn .btn-label { position: relative; z-index: 1; }
      ` })] }));
}
/* ====================== Helpers: MultiSelect ====================== */
function MultiSelect(props) {
    const { label, options, value, onChange, disabled, placeholder } = props;
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState("");
    const filtered = useMemo(() => {
        const s = q.trim().toLowerCase();
        if (!s)
            return options;
        return options.filter(o => o.label.toLowerCase().includes(s) || o.value.toLowerCase().includes(s));
    }, [q, options]);
    const toggle = (v) => {
        if (value.includes(v))
            onChange(value.filter(x => x !== v));
        else
            onChange([...value, v]);
    };
    const allValues = options.map(o => o.value);
    return (_jsxs("div", { className: "ms", children: [_jsx("div", { className: "ms-label", children: label }), _jsxs("button", { type: "button", className: "ms-trigger btn", disabled: disabled, onClick: () => setOpen(o => !o), title: value.join(", "), children: [_jsx("span", { className: "btn-label", children: value.length ? `${value.length} selected` : (placeholder || "Select…") }), _jsx("span", { className: "ms-caret", children: "\u25BE" })] }), open && (_jsxs("div", { className: "ms-pop", children: [_jsxs("div", { className: "ms-top", children: [_jsx("input", { className: "ms-search", placeholder: "Search\u2026", value: q, onChange: e => setQ(e.target.value) }), _jsxs("div", { className: "ms-actions", children: [_jsx("button", { type: "button", className: "btn", onClick: () => onChange(allValues), children: _jsx("span", { className: "btn-label", children: "Select All" }) }), _jsx("button", { type: "button", className: "btn", onClick: () => onChange([]), children: _jsx("span", { className: "btn-label", children: "Clear" }) })] })] }), _jsx("div", { className: "ms-list", children: filtered.length === 0 ? (_jsx("div", { className: "ms-empty", children: "No options" })) : filtered.map(o => (_jsxs("label", { className: "ms-row", children: [_jsx("input", { type: "checkbox", checked: value.includes(o.value), onChange: () => toggle(o.value) }), _jsx("span", { children: o.label })] }, o.value))) })] }))] }));
}
/* ====================== Tabs ====================== */
function UsersTab(props) {
    const { meta, userList, emailExists, busy, newEmail, newFirstName, newLastName, newRole, setNewEmail, setNewFirstName, setNewLastName, setNewRole, propose, canEditRow } = props;
    const roles = (meta === null || meta === void 0 ? void 0 : meta.roles) || [];
    const [editRoleFor, setEditRoleFor] = useState(null);
    const [editRoleValue, setEditRoleValue] = useState("");
    return (_jsxs("div", { className: "panel", children: [_jsxs("div", { className: "row mb-2", style: { alignItems: "center" }, children: [_jsx("h3", { className: "mb-2", style: { marginBottom: 0 }, children: "Users" }), !!(meta === null || meta === void 0 ? void 0 : meta.admins_count) && meta.admins_count < 2 && (_jsx("span", { className: "pill warn", title: "Admin changes apply immediately.", children: "Admin Changes apply immediately" }))] }), _jsx("div", { className: "card mb-3", children: _jsxs("div", { className: "row gap-2", children: [_jsx("input", { placeholder: "Email", value: newEmail, onChange: e => setNewEmail(e.target.value) }), newEmail && emailExists && (_jsx("span", { style: { color: "#dc2626", fontSize: 12 }, children: "Email already exists" })), _jsx("input", { placeholder: "First", value: newFirstName, onChange: e => setNewFirstName(e.target.value) }), _jsx("input", { placeholder: "Last", value: newLastName, onChange: e => setNewLastName(e.target.value) }), _jsx("select", { value: newRole, onChange: e => setNewRole(e.target.value), children: roles.map(r => _jsx("option", { value: r, children: r }, r)) }), _jsx("button", { className: "btn primary", style: { color: "#fff" }, disabled: busy || !newEmail || !newFirstName || !newLastName || emailExists, onClick: () => propose({
                                action: "create_user",
                                target_email: newEmail,
                                payload: { first_name: newFirstName, last_name: newLastName, role: newRole, entities: [], entity_groups: [] },
                            }), children: _jsx("span", { className: "btn-label", children: "Create" }) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: () => { setNewEmail(""); setNewFirstName(""); setNewLastName(""); }, children: _jsx("span", { className: "btn-label", children: "Clear" }) })] }) }), _jsx("div", { className: "card", children: _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Email" }), _jsx("th", { children: "Name" }), _jsx("th", { children: "Role" }), _jsx("th", { children: "Entities" }), _jsx("th", { children: "Groups" }), _jsx("th", { children: "Last Login" }), _jsx("th", { className: "w-220", children: "Actions" })] }) }), _jsxs("tbody", { children: [userList.map(u => {
                                    var _a, _b;
                                    return (_jsxs("tr", { children: [_jsx("td", { children: u.email }), _jsxs("td", { children: [u.first, " ", u.last] }), _jsx("td", { children: u.role }), _jsx("td", { style: { whiteSpace: "pre-wrap" }, children: (_a = u.entities) === null || _a === void 0 ? void 0 : _a.join(", ") }), _jsx("td", { style: { whiteSpace: "pre-wrap" }, children: (_b = u.entity_groups) === null || _b === void 0 ? void 0 : _b.join(", ") }), _jsx("td", { children: u.last_login_at || "" }), _jsx("td", { className: "text-right", children: _jsxs("div", { className: "row", style: { justifyContent: "flex-end" }, children: [_jsx("button", { className: "btn", style: { color: "#111827" }, disabled: busy || !canEditRow(u), onClick: () => propose({ action: "reset_password", target_email: u.email, payload: {} }), children: _jsx("span", { className: "btn-label", children: "Reset PW" }) }), _jsx("button", { className: "btn", style: { color: "#111827" }, disabled: busy || !canEditRow(u), onClick: () => { setEditRoleFor(u.email); setEditRoleValue(u.role); }, children: _jsx("span", { className: "btn-label", children: "Change Role" }) }), editRoleFor === u.email && (_jsxs("div", { className: "row", style: { marginTop: 6 }, children: [_jsx("select", { value: editRoleValue, onChange: (e) => setEditRoleValue(e.target.value), children: roles.map(r => _jsx("option", { value: r, children: r }, r)) }), _jsx("button", { className: "btn primary", style: { color: "#fff" }, disabled: busy, onClick: () => {
                                                                        propose({ action: "change_role", target_email: u.email, payload: { role: editRoleValue } });
                                                                        setEditRoleFor(null);
                                                                    }, children: _jsx("span", { className: "btn-label", children: "Apply" }) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: () => setEditRoleFor(null), children: _jsx("span", { className: "btn-label", children: "Cancel" }) })] })), _jsx("button", { className: "btn danger", style: { color: "#991b1b" }, disabled: busy || !canEditRow(u), onClick: () => {
                                                                if (!confirm(`Delete ${u.email}?`))
                                                                    return;
                                                                propose({ action: "delete_user", target_email: u.email, payload: {} });
                                                            }, children: _jsx("span", { className: "btn-label", children: "Delete" }) })] }) })] }, u.email));
                                }), userList.length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 7, className: "empty", children: "No users found" }) })] })] }) })] }));
}
function RightsTab(props) {
    const { meta, userList, groups, busy, propose, flash, refreshGroups } = props;
    // ----- Assign Rights section -----
    const [selectedUser, setSelectedUser] = useState(null);
    const [selEntities, setSelEntities] = useState([]);
    const [selGroups, setSelGroups] = useState([]);
    const entityOptions = useMemo(() => ((meta === null || meta === void 0 ? void 0 : meta.entities) || []).map((e) => ({
        value: e.code,
        label: e.name ? `${e.code} — ${e.name}` : e.code
    })), [meta === null || meta === void 0 ? void 0 : meta.entities]);
    const entityGroupOptions = useMemo(() => ((groups === null || groups === void 0 ? void 0 : groups.entity_groups) || []).map((g) => ({ value: g.name, label: g.name })), [groups === null || groups === void 0 ? void 0 : groups.entity_groups]);
    // ----- Manage Groups section state -----
    const [newUGName, setNewUGName] = useState("");
    const [newEGName, setNewEGName] = useState("");
    const [ugEdits, setUgEdits] = useState({});
    const [egEdits, setEgEdits] = useState({});
    useEffect(() => {
        if (!groups)
            return;
        const ug = {};
        const eg = {};
        for (const g of groups.user_groups || [])
            ug[g.id] = [...(g.members || [])];
        for (const g of groups.entity_groups || [])
            eg[g.id] = [...(g.entities || [])];
        setUgEdits(ug);
        setEgEdits(eg);
    }, [groups]);
    const userOptions = useMemo(() => (userList || []).map(u => ({ value: u.email, label: `${u.email} — ${u.first} ${u.last}`.trim() })), [userList]);
    // REPLACE createUserGroup with:
    const createUserGroup = useCallback(async () => {
        const name = newUGName.trim();
        if (!name)
            return flash("Enter a user group name");
        const norm = (s) => s.trim().toLowerCase();
        const exists = ((groups === null || groups === void 0 ? void 0 : groups.user_groups) || []).some(g => norm(g.name) === norm(name)) ||
            ((groups === null || groups === void 0 ? void 0 : groups.entity_groups) || []).some(g => norm(g.name) === norm(name));
        if (exists) {
            flash("A group with this name already exists.");
            return;
        }
        try {
            await api.post("/admin/user-groups", { name, members: [] });
            setNewUGName("");
            flash("User group created");
            await refreshGroups();
        }
        catch (e) {
            flash((e === null || e === void 0 ? void 0 : e.message) || "Failed to create user group");
        }
    }, [newUGName, groups, flash, refreshGroups]);
    // REPLACE createEntityGroup with:
    const createEntityGroup = useCallback(async () => {
        const name = newEGName.trim();
        if (!name)
            return flash("Enter an entity group name");
        const norm = (s) => s.trim().toLowerCase();
        const exists = ((groups === null || groups === void 0 ? void 0 : groups.entity_groups) || []).some(g => norm(g.name) === norm(name)) ||
            ((groups === null || groups === void 0 ? void 0 : groups.user_groups) || []).some(g => norm(g.name) === norm(name));
        if (exists) {
            flash("A group with this name already exists.");
            return;
        }
        try {
            await api.post("/admin/entity-groups", { name, entities: [] });
            setNewEGName("");
            flash("Entity group created");
            await refreshGroups();
        }
        catch (e) {
            flash((e === null || e === void 0 ? void 0 : e.message) || "Failed to create entity group");
        }
    }, [newEGName, groups, flash, refreshGroups]);
    const saveUserGroup = useCallback(async (id) => {
        const members = ugEdits[id] || [];
        const { status } = await api.put(`/admin/user-groups/${id}`, { id, members });
        if (status !== 200)
            return flash("Failed to update user group");
        flash("User group updated");
        await refreshGroups();
    }, [ugEdits, flash, refreshGroups]);
    const saveEntityGroup = useCallback(async (id) => {
        const entities = egEdits[id] || [];
        const { status } = await api.put(`/admin/entity-groups/${id}`, { id, entities });
        if (status !== 200)
            return flash("Failed to update entity group");
        flash("Entity group updated");
        await refreshGroups();
    }, [egEdits, flash, refreshGroups]);
    const deleteUserGroup = useCallback(async (id, name) => {
        if (!id)
            return;
        if (!window.confirm(`Delete user group "${name || id}"?\nThis cannot be undone.`))
            return;
        await api.delete(`/admin/user-groups/${encodeURIComponent(id)}`);
        flash("User group deleted");
        await refreshGroups();
    }, [flash, refreshGroups]);
    const deleteEntityGroup = useCallback(async (id, name) => {
        if (!id)
            return;
        if (!window.confirm(`Delete entity group "${name || id}"?\nThis cannot be undone.`))
            return;
        await api.delete(`/admin/entity-groups/${encodeURIComponent(id)}`);
        flash("Entity group deleted");
        await refreshGroups();
    }, [flash, refreshGroups]);
    return (_jsxs("div", { className: "panel", children: [_jsx("h3", { className: "mb-2", children: "Access Rights" }), !!(meta === null || meta === void 0 ? void 0 : meta.entities_error) && (_jsx("div", { className: "card mb-2", style: { background: "#fff7ed", borderColor: "#fdba74" }, children: _jsxs("div", { style: { color: "#9a3412" }, children: [_jsx("strong", { children: "Entity master not available:" }), " ", meta.entities_error] }) })), _jsxs("div", { className: "card mb-2", children: [_jsx("div", { className: "row mb-2", children: _jsxs("select", { value: (selectedUser === null || selectedUser === void 0 ? void 0 : selectedUser.email) || "", onChange: (e) => {
                                const u = userList.find((x) => x.email === e.target.value) || null;
                                setSelectedUser(u);
                                setSelEntities((u === null || u === void 0 ? void 0 : u.entities) || []);
                                setSelGroups((u === null || u === void 0 ? void 0 : u.entity_groups) || []);
                            }, children: [_jsx("option", { value: "", children: "Select user\u2026" }), userList.map((u) => (_jsx("option", { value: u.email, children: u.email }, u.email)))] }) }), selectedUser ? (_jsxs("div", { className: "row wrap", style: { alignItems: "flex-start", gap: 20 }, children: [_jsx(MultiSelect, { label: "Entities", options: entityOptions, value: selEntities, onChange: setSelEntities, placeholder: entityOptions.length ? "Select entities…" : "No entities found" }), _jsx(MultiSelect, { label: "Entity Groups", options: entityGroupOptions, value: selGroups, onChange: setSelGroups, placeholder: entityGroupOptions.length ? "Select groups…" : "No groups found" }), _jsx("div", { style: { flex: 1, display: "flex", alignItems: "center", justifyContent: "flex-end" }, children: _jsx("button", { className: "btn primary", style: { color: "#fff" }, disabled: busy, onClick: () => propose({
                                        action: "update_user",
                                        target_email: selectedUser.email,
                                        payload: { entities: selEntities, entity_groups: selGroups },
                                    }), children: _jsx("span", { className: "btn-label", children: "Apply Rights" }) }) })] })) : (_jsx("div", { className: "muted", children: "Select a user to assign entities or groups." }))] }), _jsxs("div", { className: "card", children: [_jsx("h4", { className: "mb-2", children: "Manage Groups" }), _jsxs("div", { className: "row wrap mb-2", style: { gap: 16 }, children: [_jsxs("div", { className: "row", style: { gap: 8 }, children: [_jsx("input", { placeholder: "New user group name", value: newUGName, onChange: e => setNewUGName(e.target.value) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: createUserGroup, children: _jsx("span", { className: "btn-label", children: "Create User Group" }) })] }), _jsxs("div", { className: "row", style: { gap: 8 }, children: [_jsx("input", { placeholder: "New entity group name", value: newEGName, onChange: e => setNewEGName(e.target.value) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: createEntityGroup, children: _jsx("span", { className: "btn-label", children: "Create Entity Group" }) })] })] }), _jsxs("div", { className: "mb-2", children: [_jsx("h5", { children: "Entity Groups" }), ((groups === null || groups === void 0 ? void 0 : groups.entity_groups) || []).length === 0 ? (_jsx("div", { className: "muted", children: "No entity groups yet." })) : (((groups === null || groups === void 0 ? void 0 : groups.entity_groups) || []).map(g => (_jsxs("div", { className: "row wrap mb-2", style: { alignItems: "flex-start", gap: 12 }, children: [_jsx("div", { style: { minWidth: 180, fontWeight: 600 }, children: g.name }), _jsx(MultiSelect, { label: "Entities in group", options: ((meta === null || meta === void 0 ? void 0 : meta.entities) || []).map(e => ({
                                            value: e.code, label: e.name ? `${e.code} — ${e.name}` : e.code
                                        })), value: egEdits[g.id] || [], onChange: (v) => setEgEdits(s => ({ ...s, [g.id]: v })) }), _jsx("button", { className: "btn primary same", style: { color: "#fff" }, onClick: () => saveEntityGroup(g.id), children: _jsx("span", { className: "btn-label", children: "Save" }) }), _jsx("button", { className: "btn danger same", style: { color: "#991b1b" }, onClick: () => deleteEntityGroup(g.id, g.name), children: _jsx("span", { className: "btn-label", children: "Delete" }) })] }, g.id))))] }), _jsxs("div", { children: [_jsx("h5", { children: "User Groups" }), ((groups === null || groups === void 0 ? void 0 : groups.user_groups) || []).length === 0 ? (_jsx("div", { className: "muted", children: "No user groups yet." })) : (((groups === null || groups === void 0 ? void 0 : groups.user_groups) || []).map(g => (_jsxs("div", { className: "row wrap mb-2", style: { alignItems: "flex-start", gap: 12 }, children: [_jsx("div", { style: { minWidth: 180, fontWeight: 600 }, children: g.name }), _jsx(MultiSelect, { label: "Members", options: userOptions, value: ugEdits[g.id] || [], onChange: (v) => setUgEdits(s => ({ ...s, [g.id]: v })) }), _jsx("button", { className: "btn primary same", style: { color: "#fff" }, onClick: () => saveUserGroup(g.id), children: _jsx("span", { className: "btn-label", children: "Save" }) }), _jsx("button", { className: "btn danger same", style: { color: "#991b1b" }, onClick: () => deleteUserGroup(g.id, g.name), children: _jsx("span", { className: "btn-label", children: "Delete" }) })] }, g.id))))] })] })] }));
}
function ViewRightsTab(props) {
    const { meta } = props;
    const [byUser, setByUser] = useState([]);
    const [byEntity, setByEntity] = useState([]);
    const [groups, setGroups] = useState(null);
    const nameByCode = useMemo(() => {
        const map = {};
        for (const e of ((meta === null || meta === void 0 ? void 0 : meta.entities) || []))
            map[e.code] = e.name || "";
        return map;
    }, [meta === null || meta === void 0 ? void 0 : meta.entities]);
    useEffect(() => {
        (async () => {
            try {
                const data = await api.get("/admin/rights/view").then(r => r.data);
                setByUser(data.by_user || []);
                setByEntity(data.by_entity || []);
            }
            catch { /* noop */ }
            try {
                const g = await api.get("/admin/groups").then(r => r.data);
                setGroups(g);
            }
            catch { /* noop */ }
        })();
    }, []);
    return (_jsxs("div", { className: "panel", children: [_jsx("h3", { className: "mb-2", children: "View Access Rights" }), _jsxs("div", { className: "card mb-3", children: [_jsx("h4", { children: "By User" }), _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "User" }), _jsx("th", { children: "Email" }), _jsx("th", { children: "Groups" }), _jsx("th", { children: "Entities (effective)" })] }) }), _jsxs("tbody", { children: [byUser.map((r, i) => (_jsxs("tr", { children: [_jsx("td", { children: r.user_name }), _jsx("td", { children: r.email }), _jsx("td", { children: (r.user_groups || []).join(", ") }), _jsx("td", { children: (r.entities || []).join(", ") })] }, i))), byUser.length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 4, className: "empty", children: "No data" }) })] })] })] }), _jsxs("div", { className: "card mb-3", children: [_jsx("h4", { children: "By Entity / Group" }), _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Entity/Group" }), _jsx("th", { children: "Entity Name" }), _jsx("th", { children: "Users / User Groups" })] }) }), _jsxs("tbody", { children: [byEntity.map((r, i) => {
                                        const label = r.entity_or_group;
                                        const isGroup = /\(group\)$/.test(label);
                                        const code = isGroup ? "" : label; // for plain entity codes
                                        const name = isGroup ? "" : (nameByCode[code] || "");
                                        return (_jsxs("tr", { children: [_jsx("td", { children: label }), _jsx("td", { children: name }), _jsx("td", { children: (r.users_or_groups || []).join(", ") })] }, i));
                                    }), byEntity.length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 3, className: "empty", children: "No data" }) })] })] })] }), _jsxs("div", { className: "card mb-3", children: [_jsx("h4", { children: "User Groups \u2192 Members" }), _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Group" }), _jsx("th", { children: "Members" })] }) }), _jsxs("tbody", { children: [((groups === null || groups === void 0 ? void 0 : groups.user_groups) || []).map((g) => (_jsxs("tr", { children: [_jsx("td", { children: g.name }), _jsx("td", { children: (g.members || []).join(", ") })] }, g.id))), ((groups === null || groups === void 0 ? void 0 : groups.user_groups) || []).length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 2, className: "empty", children: "No user groups" }) })] })] })] }), _jsxs("div", { className: "card", children: [_jsx("h4", { children: "Entity Groups \u2192 Entities" }), _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Group" }), _jsx("th", { children: "Entities" })] }) }), _jsxs("tbody", { children: [((groups === null || groups === void 0 ? void 0 : groups.entity_groups) || []).map((g) => (_jsxs("tr", { children: [_jsx("td", { children: g.name }), _jsx("td", { children: (g.entities || []).join(", ") })] }, g.id))), ((groups === null || groups === void 0 ? void 0 : groups.entity_groups) || []).length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 2, className: "empty", children: "No entity groups" }) })] })] })] })] }));
}
function ApprovalsTab(props) {
    const { pending, busy, decide, selfEmail } = props;
    return (_jsxs("div", { className: "panel", children: [_jsx("h3", { className: "mb-2", children: "Pending Approvals" }), _jsx("div", { className: "card", children: _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "When" }), _jsx("th", { children: "Requested By" }), _jsx("th", { children: "Action" }), _jsx("th", { children: "Target" }), _jsx("th", { children: "Payload" }), _jsx("th", { className: "w-220", children: "Decision" })] }) }), _jsxs("tbody", { children: [pending.map((p) => {
                                    const isSelf = selfEmail && (p.requested_by || "").toLowerCase() === selfEmail;
                                    return (_jsxs("tr", { children: [_jsx("td", { children: p.requested_at }), _jsx("td", { children: p.requested_by }), _jsx("td", { children: p.action }), _jsx("td", { children: p.target_email }), _jsx("td", { style: { whiteSpace: "pre-wrap" }, children: _jsx("code", { style: { fontSize: 12 }, children: JSON.stringify(p.payload) }) }), _jsx("td", { className: "text-right", children: (() => {
                                                    const isSelf = (!!selfEmail) && ((p.requested_by || "").toLowerCase() === selfEmail);
                                                    return (_jsxs(_Fragment, { children: [_jsx("button", { className: "btn primary", style: { color: "#fff" }, disabled: busy || isSelf, onClick: () => decide(p.id, true), children: _jsx("span", { className: "btn-label", children: "Approve" }) }), _jsx("button", { className: "btn", style: { color: "#111827" }, disabled: busy || isSelf, onClick: () => decide(p.id, false), children: _jsx("span", { className: "btn-label", children: "Reject" }) })] }));
                                                })() })] }, p.id || Math.random()));
                                }), pending.length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 6, className: "empty", children: "Nothing pending" }) })] })] }) })] }));
}
function AuditTab(props) {
    const { audit, exportAudit } = props;
    return (_jsxs("div", { className: "panel", children: [_jsx("h3", { className: "mb-2", children: "Audit Log" }), _jsxs("div", { className: "row mb-2", children: [_jsx("button", { className: "btn", style: { color: "#111827" }, onClick: () => exportAudit("xlsx"), children: _jsx("span", { className: "btn-label", children: "Download Excel" }) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: () => exportAudit("csv"), children: _jsx("span", { className: "btn-label", children: "Download CSV" }) }), _jsx("button", { className: "btn", style: { color: "#111827" }, onClick: () => exportAudit("pdf"), children: _jsx("span", { className: "btn-label", children: "Download PDF" }) })] }), _jsx("div", { className: "card", children: _jsxs("table", { className: "grid", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "When" }), _jsx("th", { children: "Actor" }), _jsx("th", { children: "Action" }), _jsx("th", { children: "Target" }), _jsx("th", { children: "Payload" })] }) }), _jsxs("tbody", { children: [audit.map((a) => (_jsxs("tr", { children: [_jsx("td", { children: a.at }), _jsx("td", { children: a.actor }), _jsx("td", { children: a.action }), _jsx("td", { children: a.target_email || "" }), _jsx("td", { style: { whiteSpace: "pre-wrap" }, children: _jsx("code", { style: { fontSize: 12 }, children: JSON.stringify(a.payload) }) })] }, a.id))), audit.length === 0 && _jsx("tr", { children: _jsx("td", { colSpan: 5, className: "empty", children: "No audit entries" }) })] })] }) })] }));
}
