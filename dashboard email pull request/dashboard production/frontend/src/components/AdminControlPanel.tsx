import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import api from "../services/api";

/* ========== Types (flexible) ========== */
type AdminUser = {
  email: string;
  first: string;
  last: string;
  role: string;
  entities: string[];
  entity_groups: string[];
  force_reset?: boolean;
  last_login_at?: string | null;
};

type PendingItem = {
  id: string | null;
  action: string;
  target_email?: string;
  payload: any;
  requested_by?: string;
  requested_at?: string;
  approved_by?: string | null;
  approved_at?: string | null;
  rejected_by?: string | null;
  rejected_at?: string | null;
  reason?: string | null;
  status?: "pending" | "approved" | "rejected";
  message?: string;
  temp_password?: string;
};

type AuditRow = {
  id: string;
  actor: string;
  action: string;
  target_email?: string;
  payload: any;
  at: string;
};

type AdminMeta = {
  roles: string[];
  status_rules?: any;
  entities?: { code: string; name: string }[];
  entities_error?: string | null;
  super_admin: string;
  admins_count?: number;
};

type GroupsPayload = {
  user_groups: { id: string; name: string; members: string[] }[];
  entity_groups: { id: string; name: string; entities: string[] }[];
};


/* ========================================================================== */

export default function AdminControlPanel() {
  const [activeTab, setActiveTab] = useState<
    "users" | "rights" | "view" | "approvals" | "audit"
  >("users");

  const [meta, setMeta] = useState<AdminMeta | null>(null);
  const [groups, setGroups] = useState<GroupsPayload | null>(null);
  const [userList, setUserList] = useState<AdminUser[]>([]);
  const [pending, setPending] = useState<PendingItem[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [selfEmail, setSelfEmail] = useState<string>("");

  useEffect(() => {
    api
      .get("/auth/me")
      .then(({ data }) => setSelfEmail((data?.email || "").toLowerCase()))
      .catch(() => {});
  }, []);

  // confirmations banner
  const [notice, setNotice] = useState<string | null>(null);
  const flashTimer = useRef<number | null>(null);
  const flash = useCallback((msg: string) => {
    setNotice(msg);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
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
      const results = await Promise.all(
      [fetchMeta(), fetchUsers(), fetchPending(), fetchAudit(), fetchGroups()]
        .map(p => p.then(() => true).catch(() => false))
    );
    const failed = results.filter(ok => !ok).length;
    if (failed) flash(`Some admin data failed to load (${failed}). Check your login/permissions.`);
    })();
    return () => { if (flashTimer.current) window.clearTimeout(flashTimer.current); };
  }, [fetchMeta, fetchUsers, fetchPending, fetchAudit, fetchGroups, flash]);


  // Users tab form state (controlled)
  const [newEmail, setNewEmail] = useState("");
  const [newFirstName, setNewFirstName] = useState("");
  const [newLastName, setNewLastName] = useState("");
  const [newRole, setNewRole] = useState("Entity Controller");

  const roles = meta?.roles || [];
  const superAdminEmail = (meta?.super_admin || "").toLowerCase();
  const emailExists = useMemo(
    () => userList.some((u) => u.email.toLowerCase() === newEmail.trim().toLowerCase()),
    [userList, newEmail]
  );
  const canEditRow = useCallback(
    (u: AdminUser) => u.email.toLowerCase() !== superAdminEmail,
    [superAdminEmail]
  );

    // --- SharePoint sync controls ---
  const [periodInput, setPeriodInput] = useState("");

  const syncPeriod = useCallback(async () => {
    const p = periodInput.trim();
    if (!p) return flash("Enter a period like Jul-25 or Aug-25");
    try {
      const { data: j } = await api.post("/admin/sharepoint/sync", null, { params: { period: p } });
      flash(`Synced ${p} (${(j?.downloaded || []).length} file(s))`);
      await Promise.all([fetchMeta(), fetchUsers(), fetchPending(), fetchAudit(), fetchGroups()]);
    } catch (e:any) {
      flash(e?.message || "Sync failed");
    }
  }, [periodInput, flash, fetchMeta, fetchUsers, fetchPending, fetchAudit, fetchGroups]);

  const syncLatest = useCallback(async () => {
    try {
      const { data: j } = await api.post("/admin/sharepoint/sync-latest");
      flash(`Synced latest: ${j?.period || "(unknown)"} (${(j?.downloaded || []).length} file(s))`);
      await Promise.all([fetchMeta(), fetchUsers(), fetchPending(), fetchAudit(), fetchGroups()]);
    } catch (e:any) {
      flash(e?.message || "Sync latest failed");
    }
  }, [flash, fetchMeta, fetchUsers, fetchPending, fetchAudit, fetchGroups]);

  const syncEntities = useCallback(async () => {
    try {
      await api.post("/admin/sync/entities");
      flash("Entities.xlsx synced successfully.");
      await Promise.all([fetchMeta(), fetchUsers(), fetchPending(), fetchAudit(), fetchGroups()]);
    } catch (e:any) {
      flash(e?.message || "Sync Entities failed");
    }
  }, [flash, fetchMeta, fetchUsers, fetchPending, fetchAudit, fetchGroups]);


  // Actions (users / approvals / audit)
  const propose = useCallback(async (body: { action: string; target_email?: string; payload: any }) => {
    setBusy(true);
    try {
      const payload = { ...body.payload };
      if (!payload.email && body.target_email) payload.email = body.target_email;

      const { data: item } = await api.post("/admin/users/propose", {
        action: body.action,
        payload,
      });

      const isAuto = item?.status === "approved" || !!item?.approved_at || /auto-approve/i.test(item?.message || "");
      if (item?.temp_password) {
        flash(`${item.message || (isAuto ? "Applied" : "Submitted")}  |  Temp password: ${item.temp_password}`);
      } else if (isAuto) {
        flash(item.message || "Applied");
      } else {
        flash(item.message || "Submitted for approval");
      }

      if (/create|update|delete|change_role|reset_password/i.test(body.action)) {
        await Promise.all([fetchUsers(), fetchAudit()]);
      }
      if (/^create(_user)?$/.test(body.action)) {
        setNewEmail(""); setNewFirstName(""); setNewLastName("");
      }
      if (!isAuto && item?.id && (item.status || "pending") === "pending") {
        setPending(p => [...p, item]);
      }
    } catch (e:any) {
      flash(e?.message || "Action failed");
    } finally {
      setBusy(false);
    }
  }, [flash, fetchUsers, fetchAudit]);


  const decide = useCallback(async (id: string, approve: boolean) => {
    setBusy(true);
    try {
      const { data } = await api.post("/admin/pending/decide", { id, approve });
      if (data?.temp_password) {
        flash(`${data.message || "Approved"}  |  Temp password: ${data.temp_password}`);
      } else {
        flash(data.message || (approve ? "Approved" : "Rejected"));
      }
      setPending(p => p.filter(x => x.id !== id));
      await Promise.all([fetchUsers(), fetchAudit()]);
    } catch (e:any) {
      flash(e?.message || "Decision failed");
    } finally {
      setBusy(false);
    }
  }, [flash, fetchUsers, fetchAudit]);

  const exportAudit = useCallback(async (format: "xlsx" | "csv" | "pdf") => {
    try {
      const { data: blob } = await api.get("/admin/audit/export", {
        params: { format },
        responseType: "blob",
      });
     const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `admin_audit.${format}`; document.body.appendChild(a);
      a.click(); a.remove(); URL.revokeObjectURL(url);
      flash(`Downloaded ${format.toUpperCase()}`);
    } catch (e:any) {
      flash(e?.message || "Export failed");
    }
  }, [flash]);


  return (
    <div>
      {notice && (
        <div
          className="card"
          style={{ background: "#ecfeff", borderColor: "#22d3ee", marginBottom: 8 }}
        >
          {notice}
        </div>
      )}

      <div className="tabs mb-2">
        <button className={`tab ${activeTab==="users"?"active":""}`} onClick={()=>setActiveTab("users")}><span className="btn-label">Users</span></button>
        <button className={`tab ${activeTab==="rights"?"active":""}`} onClick={()=>setActiveTab("rights")}><span className="btn-label">Access Rights</span></button>
        <button className={`tab ${activeTab==="view"?"active":""}`} onClick={()=>setActiveTab("view")}><span className="btn-label">View Access Rights</span></button>
        <button className={`tab ${activeTab==="approvals"?"active":""}`} onClick={()=>setActiveTab("approvals")}><span className="btn-label">Approvals</span></button>
        <button className={`tab ${activeTab==="audit"?"active":""}`} onClick={()=>setActiveTab("audit")}><span className="btn-label">Audit Log</span></button>
      </div>

            {/* --- SharePoint Sync utilities --- */}
      <div className="card mb-2">
        <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
          <strong>SharePoint Sync</strong>
          <input
            placeholder="Enter period e.g. Aug-25"
            value={periodInput}
            onChange={(e) => setPeriodInput(e.target.value)}
          />
          <button className="btn" style={{ color: "#111827" }} onClick={syncPeriod}>
            <span className="btn-label">Sync Period</span>
          </button>
          <button className="btn" style={{ color: "#111827" }} onClick={syncLatest}>
            <span className="btn-label">Sync Latest</span>
          </button>
          <button className="btn" style={{ color: "#111827" }} onClick={syncEntities}>
            <span className="btn-label">Sync Entities</span>
          </button>
        </div>
      </div>

      {activeTab === "users" && (
        <UsersTab
          meta={meta}
          userList={userList}
          emailExists={emailExists}
          busy={busy}
          newEmail={newEmail}
          newFirstName={newFirstName}
          newLastName={newLastName}
          newRole={newRole}
          setNewEmail={setNewEmail}
          setNewFirstName={setNewFirstName}
          setNewLastName={setNewLastName}
          setNewRole={setNewRole}
          propose={propose}
          canEditRow={canEditRow}
        />
      )}

      {activeTab === "rights" && (
        <RightsTab
          meta={meta}
          userList={userList}
          groups={groups}
          busy={busy}
          propose={propose}
          flash={flash}
          refreshGroups={fetchGroups}
        />
      )}

      {activeTab === "view" && <ViewRightsTab meta={meta} />}

      {activeTab === "approvals" && (
        <ApprovalsTab
          pending={pending}
          busy={busy}
          decide={decide}
          selfEmail={selfEmail}
        />
      )}

      {activeTab === "audit" && <AuditTab audit={audit} exportAudit={exportAudit} />}

      <style>{`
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
      `}</style>
    </div>
  );
}

/* ====================== Helpers: MultiSelect ====================== */

function MultiSelect(props: {
  label: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const { label, options, value, onChange, disabled, placeholder } = props;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return options;
    return options.filter(o => o.label.toLowerCase().includes(s) || o.value.toLowerCase().includes(s));
  }, [q, options]);

  const toggle = (v: string) => {
    if (value.includes(v)) onChange(value.filter(x => x !== v));
    else onChange([...value, v]);
  };

  const allValues = options.map(o => o.value);

  return (
    <div className="ms">
      <div className="ms-label">{label}</div>
      <button
        type="button"
        className="ms-trigger btn"
        disabled={disabled}
        onClick={() => setOpen(o => !o)}
        title={value.join(", ")}
      >
        <span className="btn-label">{value.length ? `${value.length} selected` : (placeholder || "Select…")}</span>
        <span className="ms-caret">▾</span>
      </button>
      {open && (
        <div className="ms-pop">
          <div className="ms-top">
            <input
              className="ms-search"
              placeholder="Search…"
              value={q}
              onChange={e => setQ(e.target.value)}
            />
            <div className="ms-actions">
              <button type="button" className="btn" onClick={() => onChange(allValues)}><span className="btn-label">Select All</span></button>
              <button type="button" className="btn" onClick={() => onChange([])}><span className="btn-label">Clear</span></button>
            </div>
          </div>
          <div className="ms-list">
            {filtered.length === 0 ? (
              <div className="ms-empty">No options</div>
            ) : filtered.map(o => (
              <label key={o.value} className="ms-row">
                <input
                  type="checkbox"
                  checked={value.includes(o.value)}
                  onChange={() => toggle(o.value)}
                />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ====================== Tabs ====================== */

function UsersTab(props: {
  meta: AdminMeta | null;
  userList: AdminUser[];
  emailExists: boolean;
  busy: boolean;
  newEmail: string; newFirstName: string; newLastName: string; newRole: string;
  setNewEmail: (v: string) => void;
  setNewFirstName: (v: string) => void;
  setNewLastName: (v: string) => void;
  setNewRole: (v: string) => void;
  propose: (b: { action: string; target_email?: string; payload: any }) => Promise<void>;
  canEditRow: (u: AdminUser) => boolean;
}) {
  const { meta, userList, emailExists, busy, newEmail, newFirstName, newLastName, newRole,
    setNewEmail, setNewFirstName, setNewLastName, setNewRole, propose, canEditRow } = props;
  const roles = meta?.roles || [];
  const [editRoleFor, setEditRoleFor] = useState<string | null>(null);
  const [editRoleValue, setEditRoleValue] = useState<string>("");
  return (
    <div className="panel">
      <div className="row mb-2" style={{ alignItems: "center" }}>
        <h3 className="mb-2" style={{ marginBottom: 0 }}>Users</h3>
        {!!meta?.admins_count && meta.admins_count < 2 && (
          <span className="pill warn" title="Admin changes apply immediately.">
            Admin Changes apply immediately
          </span>
        )}
      </div>

      <div className="card mb-3">
        <div className="row gap-2">
          <input placeholder="Email" value={newEmail} onChange={e => setNewEmail(e.target.value)} />
          {newEmail && emailExists && (
            <span style={{ color: "#dc2626", fontSize: 12 }}>Email already exists</span>
          )}
          <input placeholder="First" value={newFirstName} onChange={e => setNewFirstName(e.target.value)} />
          <input placeholder="Last" value={newLastName} onChange={e => setNewLastName(e.target.value)} />
          <select value={newRole} onChange={e => setNewRole(e.target.value)}>
            {roles.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
          <button
            className="btn primary"
            style={{ color: "#fff" }}
            disabled={busy || !newEmail || !newFirstName || !newLastName || emailExists}
            onClick={() => propose({
              action: "create_user",
              target_email: newEmail,
              payload: { first_name: newFirstName, last_name: newLastName, role: newRole, entities: [], entity_groups: [] },
            })}
          >
            <span className="btn-label">Create</span>
          </button>
          <button className="btn" style={{ color: "#111827" }} onClick={() => { setNewEmail(""); setNewFirstName(""); setNewLastName(""); }}>
            <span className="btn-label">Clear</span>
          </button>
        </div>
      </div>

      <div className="card">
        <table className="grid">
          <thead><tr>
            <th>Email</th><th>Name</th><th>Role</th><th>Entities</th><th>Groups</th><th>Last Login</th><th className="w-220">Actions</th>
          </tr></thead>
          <tbody>
            {userList.map(u => (
              <tr key={u.email}>
                <td>{u.email}</td>
                <td>{u.first} {u.last}</td>
                <td>{u.role}</td>
                <td style={{whiteSpace:"pre-wrap"}}>{u.entities?.join(", ")}</td>
                <td style={{whiteSpace:"pre-wrap"}}>{u.entity_groups?.join(", ")}</td>
                <td>{u.last_login_at || ""}</td>
                <td className="text-right">
                  <div className="row" style={{justifyContent:"flex-end"}}>
                    <button className="btn" style={{ color: "#111827" }} disabled={busy || !canEditRow(u)} onClick={() =>
                      propose({ action: "reset_password", target_email: u.email, payload: {} })
                    }><span className="btn-label">Reset PW</span></button>
                    <button
                      className="btn"
                      style={{ color: "#111827" }}
                      disabled={busy || !canEditRow(u)}
                      onClick={() => { setEditRoleFor(u.email); setEditRoleValue(u.role); }}
                    >
                      <span className="btn-label">Change Role</span>
                    </button>
                    {editRoleFor === u.email && (
                      <div className="row" style={{ marginTop: 6 }}>
                        <select value={editRoleValue} onChange={(e) => setEditRoleValue(e.target.value)}>
                          {roles.map(r => <option key={r} value={r}>{r}</option>)}
                        </select>
                        <button
                          className="btn primary"
                          style={{ color: "#fff" }}
                          disabled={busy}
                          onClick={() => {
                            propose({ action: "change_role", target_email: u.email, payload: { role: editRoleValue } });
                            setEditRoleFor(null);
                          }}
                        >
                          <span className="btn-label">Apply</span>
                        </button>
                        <button className="btn" style={{ color: "#111827" }} onClick={() => setEditRoleFor(null)}>
                          <span className="btn-label">Cancel</span>
                        </button>
                      </div>
                    )}
                    <button className="btn danger" style={{ color: "#991b1b" }} disabled={busy || !canEditRow(u)} onClick={() => {
                      if (!confirm(`Delete ${u.email}?`)) return;
                      propose({ action: "delete_user", target_email: u.email, payload: {} });
                    }}><span className="btn-label">Delete</span></button>
                  </div>
                </td>
              </tr>
            ))}
            {userList.length === 0 && <tr><td colSpan={7} className="empty">No users found</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RightsTab(props: {
  meta: AdminMeta | null;
  userList: AdminUser[];
  groups: GroupsPayload | null;
  busy: boolean;
  propose: (b: { action: string; target_email?: string; payload: any }) => Promise<void>;
  flash: (m: string) => void;
  refreshGroups: () => Promise<void>;
}) {
  const { meta, userList, groups, busy, propose, flash, refreshGroups } = props;

  // ----- Assign Rights section -----
  const [selectedUser, setSelectedUser] = useState<AdminUser | null>(null);
  const [selEntities, setSelEntities] = useState<string[]>([]);
  const [selGroups, setSelGroups] = useState<string[]>([]);

  const entityOptions = useMemo(
    () => (meta?.entities || []).map((e) => ({
      value: e.code,
      label: e.name ? `${e.code} — ${e.name}` : e.code
    })),
    [meta?.entities]
  );
  const entityGroupOptions = useMemo(
    () => (groups?.entity_groups || []).map((g) => ({ value: g.name, label: g.name })),
    [groups?.entity_groups]
  );

  // ----- Manage Groups section state -----
  const [newUGName, setNewUGName] = useState("");
  const [newEGName, setNewEGName] = useState("");

  const [ugEdits, setUgEdits] = useState<Record<string, string[]>>({});
  const [egEdits, setEgEdits] = useState<Record<string, string[]>>({});

  useEffect(() => {
    if (!groups) return;
    const ug: Record<string, string[]> = {};
    const eg: Record<string, string[]> = {};
    for (const g of groups.user_groups || []) ug[g.id] = [...(g.members || [])];
    for (const g of groups.entity_groups || []) eg[g.id] = [...(g.entities || [])];
    setUgEdits(ug); setEgEdits(eg);
  }, [groups]);

  const userOptions = useMemo(
    () => (userList || []).map(u => ({ value: u.email, label: `${u.email} — ${u.first} ${u.last}`.trim() })),
    [userList]
  );

  // REPLACE createUserGroup with:
  const createUserGroup = useCallback(async () => {
    const name = newUGName.trim();
    if (!name) return flash("Enter a user group name");

    const norm = (s: string) => s.trim().toLowerCase();
    const exists =
      (groups?.user_groups || []).some(g => norm(g.name) === norm(name)) ||
      (groups?.entity_groups || []).some(g => norm(g.name) === norm(name));
    if (exists) { flash("A group with this name already exists."); return; }

    try {
      await api.post("/admin/user-groups", { name, members: [] });
      setNewUGName("");
      flash("User group created");
      await refreshGroups();
    } catch (e: any) {
      flash(e?.message || "Failed to create user group");
    }
  }, [newUGName, groups, flash, refreshGroups]);

  // REPLACE createEntityGroup with:
  const createEntityGroup = useCallback(async () => {
    const name = newEGName.trim();
    if (!name) return flash("Enter an entity group name");

    const norm = (s: string) => s.trim().toLowerCase();
    const exists =
      (groups?.entity_groups || []).some(g => norm(g.name) === norm(name)) ||
      (groups?.user_groups || []).some(g => norm(g.name) === norm(name));
    if (exists) { flash("A group with this name already exists."); return; }

    try {
      await api.post("/admin/entity-groups", { name, entities: [] });
      setNewEGName("");
      flash("Entity group created");
      await refreshGroups();
    } catch (e: any) {
      flash(e?.message || "Failed to create entity group");
    }
  }, [newEGName, groups, flash, refreshGroups]);

  const saveUserGroup = useCallback(async (id: string) => {
    const members = ugEdits[id] || [];
    const { status } = await api.put(`/admin/user-groups/${id}`, { id, members });
    if (status !== 200) return flash("Failed to update user group");
    flash("User group updated"); await refreshGroups();
  }, [ugEdits, flash, refreshGroups]);

  const saveEntityGroup = useCallback(async (id: string) => {
    const entities = egEdits[id] || [];
    const { status } = await api.put(`/admin/entity-groups/${id}`, { id, entities });
    if (status !== 200) return flash("Failed to update entity group");
    flash("Entity group updated"); await refreshGroups();
  }, [egEdits, flash, refreshGroups]);

  const deleteUserGroup = useCallback(async (id: string, name?: string) => {
    if (!id) return;
    if (!window.confirm(`Delete user group "${name || id}"?\nThis cannot be undone.`)) return;
    await api.delete(`/admin/user-groups/${encodeURIComponent(id)}`);
    flash("User group deleted"); await refreshGroups();
  }, [flash, refreshGroups]);

  const deleteEntityGroup = useCallback(async (id: string, name?: string) => {
    if (!id) return;
    if (!window.confirm(`Delete entity group "${name || id}"?\nThis cannot be undone.`)) return;
    await api.delete(`/admin/entity-groups/${encodeURIComponent(id)}`);
    flash("Entity group deleted"); await refreshGroups();
  }, [flash, refreshGroups]);

  return (
    <div className="panel">
      <h3 className="mb-2">Access Rights</h3>

      {!!meta?.entities_error && (
        <div className="card mb-2" style={{ background: "#fff7ed", borderColor: "#fdba74" }}>
          <div style={{ color: "#9a3412" }}>
            <strong>Entity master not available:</strong> {meta.entities_error}
          </div>
        </div>
      )}

      {/* -------- Assign Rights -------- */}
      <div className="card mb-2">
        <div className="row mb-2">
          <select
            value={selectedUser?.email || ""}
            onChange={(e) => {
              const u = userList.find((x) => x.email === e.target.value) || null;
              setSelectedUser(u);
              setSelEntities(u?.entities || []);
              setSelGroups(u?.entity_groups || []);
            }}
          >
            <option value="">Select user…</option>
            {userList.map((u) => (
              <option key={u.email} value={u.email}>{u.email}</option>
            ))}
          </select>
        </div>

        {selectedUser ? (
          <div className="row wrap" style={{ alignItems: "flex-start", gap: 20 }}>
            <MultiSelect
              label="Entities"
              options={entityOptions}
              value={selEntities}
              onChange={setSelEntities}
              placeholder={entityOptions.length ? "Select entities…" : "No entities found"}
            />
            <MultiSelect
              label="Entity Groups"
              options={entityGroupOptions}
              value={selGroups}
              onChange={setSelGroups}
              placeholder={entityGroupOptions.length ? "Select groups…" : "No groups found"}
            />

            <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
              <button
                className="btn primary"
                style={{ color: "#fff" }}
                disabled={busy}
                onClick={() =>
                  propose({
                    action: "update_user",
                    target_email: selectedUser!.email,
                    payload: { entities: selEntities, entity_groups: selGroups },
                  })
                }
              >
                <span className="btn-label">Apply Rights</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="muted">Select a user to assign entities or groups.</div>
        )}
      </div>

      {/* -------- Manage Groups -------- */}
      <div className="card">
        <h4 className="mb-2">Manage Groups</h4>

        {/* Create new groups */}
        <div className="row wrap mb-2" style={{ gap: 16 }}>
          <div className="row" style={{ gap: 8 }}>
            <input placeholder="New user group name" value={newUGName} onChange={e=>setNewUGName(e.target.value)} />
            <button className="btn" style={{ color: "#111827" }} onClick={createUserGroup}><span className="btn-label">Create User Group</span></button>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <input placeholder="New entity group name" value={newEGName} onChange={e=>setNewEGName(e.target.value)} />
            <button className="btn" style={{ color: "#111827" }} onClick={createEntityGroup}><span className="btn-label">Create Entity Group</span></button>
          </div>
        </div>

        {/* Edit entity groups */}
        <div className="mb-2">
          <h5>Entity Groups</h5>
          {(groups?.entity_groups || []).length === 0 ? (
            <div className="muted">No entity groups yet.</div>
          ) : (
            (groups?.entity_groups || []).map(g => (
              <div key={g.id} className="row wrap mb-2" style={{ alignItems: "flex-start", gap: 12 }}>
                <div style={{ minWidth: 180, fontWeight: 600 }}>{g.name}</div>
                <MultiSelect
                  label="Entities in group"
                  options={(meta?.entities || []).map(e => ({
                    value: e.code, label: e.name ? `${e.code} — ${e.name}` : e.code
                  }))}
                  value={egEdits[g.id] || []}
                  onChange={(v) => setEgEdits(s => ({ ...s, [g.id]: v }))}
                />
                <button className="btn primary same" style={{ color: "#fff" }} onClick={() => saveEntityGroup(g.id)}><span className="btn-label">Save</span></button>
                <button className="btn danger same" style={{ color: "#991b1b" }} onClick={() => deleteEntityGroup(g.id, g.name)}><span className="btn-label">Delete</span></button>

              </div>
            ))
          )}
        </div>

        {/* Edit user groups */}
        <div>
          <h5>User Groups</h5>
          {(groups?.user_groups || []).length === 0 ? (
            <div className="muted">No user groups yet.</div>
          ) : (
            (groups?.user_groups || []).map(g => (
              <div key={g.id} className="row wrap mb-2" style={{ alignItems: "flex-start", gap: 12 }}>
                <div style={{ minWidth: 180, fontWeight: 600 }}>{g.name}</div>
                <MultiSelect
                  label="Members"
                  options={userOptions}
                  value={ugEdits[g.id] || []}
                  onChange={(v) => setUgEdits(s => ({ ...s, [g.id]: v }))}
                />
                <button className="btn primary same" style={{ color: "#fff" }} onClick={() => saveUserGroup(g.id)}><span className="btn-label">Save</span></button>
                <button className="btn danger same" style={{ color: "#991b1b" }} onClick={() => deleteUserGroup(g.id, g.name)}><span className="btn-label">Delete</span></button>
 
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function ViewRightsTab(props: { meta: AdminMeta | null }) {
  const { meta } = props;
  const [byUser, setByUser] = useState<any[]>([]);
  const [byEntity, setByEntity] = useState<any[]>([]);
  const [groups, setGroups] = useState<GroupsPayload | null>(null);

  const nameByCode = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of (meta?.entities || [])) map[e.code] = e.name || "";
    return map;
  }, [meta?.entities]);

  useEffect(() => {
   (async () => {
      try {
        const data = await api.get("/admin/rights/view").then(r => r.data);
        setByUser(data.by_user || []);
        setByEntity(data.by_entity || []);
      } catch { /* noop */ }
      try {
        const g = await api.get("/admin/groups").then(r => r.data);
        setGroups(g);
      } catch { /* noop */ }
    })();
  }, []);

  return (
    <div className="panel">
      <h3 className="mb-2">View Access Rights</h3>

      <div className="card mb-3">
        <h4>By User</h4>
        <table className="grid">
          <thead><tr><th>User</th><th>Email</th><th>Groups</th><th>Entities (effective)</th></tr></thead>
          <tbody>
            {byUser.map((r, i) => (
              <tr key={i}><td>{r.user_name}</td><td>{r.email}</td><td>{(r.user_groups||[]).join(", ")}</td><td>{(r.entities||[]).join(", ")}</td></tr>
            ))}
            {byUser.length === 0 && <tr><td colSpan={4} className="empty">No data</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card mb-3">
        <h4>By Entity / Group</h4>
        <table className="grid">
          <thead><tr><th>Entity/Group</th><th>Entity Name</th><th>Users / User Groups</th></tr></thead>
          <tbody>
            {byEntity.map((r, i) => {
              const label = r.entity_or_group as string;
              const isGroup = /\(group\)$/.test(label);
              const code = isGroup ? "" : label;            // for plain entity codes
              const name = isGroup ? "" : (nameByCode[code] || "");
              return (
                <tr key={i}><td>{label}</td><td>{name}</td><td>{(r.users_or_groups||[]).join(", ")}</td></tr>
              );
            })}
            {byEntity.length === 0 && <tr><td colSpan={3} className="empty">No data</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card mb-3">
        <h4>User Groups → Members</h4>
        <table className="grid">
          <thead><tr><th>Group</th><th>Members</th></tr></thead>
          <tbody>
            {(groups?.user_groups || []).map((g) => (
              <tr key={g.id}><td>{g.name}</td><td>{(g.members||[]).join(", ")}</td></tr>
            ))}
            {(groups?.user_groups || []).length === 0 && <tr><td colSpan={2} className="empty">No user groups</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h4>Entity Groups → Entities</h4>
        <table className="grid">
          <thead><tr><th>Group</th><th>Entities</th></tr></thead>
          <tbody>
            {(groups?.entity_groups || []).map((g) => (
              <tr key={g.id}><td>{g.name}</td><td>{(g.entities||[]).join(", ")}</td></tr>
            ))}
            {(groups?.entity_groups || []).length === 0 && <tr><td colSpan={2} className="empty">No entity groups</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ApprovalsTab(props: {
  pending: PendingItem[];
  busy: boolean;
  decide: (id: string, approve: boolean) => Promise<void>;
  selfEmail: string;
}) {
  const { pending, busy, decide, selfEmail } = props;
  return (
    <div className="panel">
      <h3 className="mb-2">Pending Approvals</h3>
      <div className="card">
        <table className="grid">
          <thead>
            <tr>
              <th>When</th><th>Requested By</th><th>Action</th><th>Target</th><th>Payload</th><th className="w-220">Decision</th>
            </tr>
          </thead>
          <tbody>
            {pending.map((p) => {
              const isSelf = selfEmail && (p.requested_by || "").toLowerCase() === selfEmail;
              return (
                <tr key={p.id || Math.random()}>
                  <td>{p.requested_at}</td>
                  <td>{p.requested_by}</td>
                  <td>{p.action}</td>
                  <td>{p.target_email}</td>
                  <td style={{ whiteSpace: "pre-wrap" }}>
                    <code style={{ fontSize: 12 }}>{JSON.stringify(p.payload)}</code>
                  </td>
                  <td className="text-right">
                    {/*
                      Ensure a pure boolean. When selfEmail is empty, isSelf is false.
                      When set, compare case-insensitively with requested_by.
                    */}
                    {(() => {
                      const isSelf =
                        (!!selfEmail) && ((p.requested_by || "").toLowerCase() === selfEmail);
                      return (
                        <>
                          <button
                            className="btn primary"
                            style={{ color: "#fff" }}
                            disabled={busy || isSelf}
                            onClick={() => decide(p.id!, true)}
                          >
                            <span className="btn-label">Approve</span>
                          </button>
                          <button
                            className="btn"
                            style={{ color: "#111827" }}
                            disabled={busy || isSelf}
                            onClick={() => decide(p.id!, false)}
                          >
                            <span className="btn-label">Reject</span>
                          </button>
                        </>
                      );
                    })()}
                  </td>
                </tr>
              );
            })}
            {pending.length === 0 && <tr><td colSpan={6} className="empty">Nothing pending</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}


function AuditTab(props: { audit: AuditRow[]; exportAudit: (format: "xlsx" | "csv" | "pdf") => Promise<void> }) {
  const { audit, exportAudit } = props;
  return (
    <div className="panel">
      <h3 className="mb-2">Audit Log</h3>
      <div className="row mb-2">
        <button className="btn" style={{ color: "#111827" }} onClick={() => exportAudit("xlsx")}><span className="btn-label">Download Excel</span></button>
        <button className="btn" style={{ color: "#111827" }} onClick={() => exportAudit("csv")}><span className="btn-label">Download CSV</span></button>
        <button className="btn" style={{ color: "#111827" }} onClick={() => exportAudit("pdf")}><span className="btn-label">Download PDF</span></button>
      </div>
      <div className="card">
        <table className="grid">
          <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Payload</th></tr></thead>
          <tbody>
            {audit.map((a) => (
              <tr key={a.id}>
                <td>{a.at}</td>
                <td>{a.actor}</td>
                <td>{a.action}</td>
                <td>{a.target_email || ""}</td>
                <td style={{ whiteSpace: "pre-wrap" }}><code style={{ fontSize: 12 }}>{JSON.stringify(a.payload)}</code></td>
              </tr>
            ))}
            {audit.length === 0 && <tr><td colSpan={5} className="empty">No audit entries</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
