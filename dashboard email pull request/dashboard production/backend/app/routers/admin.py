# app/routers/admin.py
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Depends, status, Request, Query
from pydantic import BaseModel, Field, EmailStr
from typing import List, Literal, Optional, Dict, Any, Set
from datetime import datetime
import io
import json
import os
import uuid
import secrets
import string
import bcrypt  # pip install bcrypt
import re
from pathlib import Path

from app.utils.config import settings
from app.services.sharepoint_client import list_files, get_access_token, Syncer

from ..services.auth_service import get_current_user as _get_current_user

from app.utils.data_loader import LAST_SYNC_TIMESTAMP

CACHE_DIR = settings.cache_path

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("")
@router.get("/")
def admin_root():
    # small health/meta stub; useful for SPA route checks
    return {"ok": True, "prefix": "/admin"}


# =============================================================================
# Auth / Users storage (NO Bearer/OAuth here)
# =============================================================================
# Try to import your project's helpers; otherwise use local JSON fallbacks
try:
    from ..services.auth_service import load_users, save_users  # type: ignore
    USING_AUTH_SERVICE = True
except Exception:
    USING_AUTH_SERVICE = False
    DATA_DIR = os.getenv("DATA_DIR", "data")
    os.makedirs(DATA_DIR, exist_ok=True)
    USERS_F = os.path.join(DATA_DIR, "users.json")

    def _read(path, default):
        if not os.path.exists(path):
            with open(path, "w", encoding="utf-8") as f:
                json.dump(default, f)
            return default
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)

    def _write(path, data):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)

    def load_users() -> List[Dict[str, Any]]:
        return _read(USERS_F, [])

    def save_users(items: List[Dict[str, Any]]):
        _write(USERS_F, items)


# -----------------------------------------------------------------------------
# Lightweight context (no tokens)
# -----------------------------------------------------------------------------
class UserCtx(BaseModel):
    email: str
    role: str
# Wrap dict from auth_service into a typed ctx so route code can use .email / .role safely
def get_user_ctx(u: dict = Depends(_get_current_user)) -> UserCtx:
    return UserCtx(email=(u or {}).get("email", ""), role=(u or {}).get("role", ""))



# =============================================================================
# SharePoint / local JSON helpers for pending, audit, groups, entities
# =============================================================================
PENDING_FILE = "pending_admin_changes.json"
AUDIT_FILE = "admin_audit_log.json"
ENTITIES_XLSX = "Entities.xlsx"
GROUP_USER_FILE = "user_groups.json"
GROUP_ENTITY_FILE = "entity_groups.json"


def _local_db_dir() -> str:
    base = os.path.join(settings.data_path(), "admin")
    os.makedirs(base, exist_ok=True)
    return base


def _sp_download_text(name: str) -> str | None:
    p = os.path.join(_local_db_dir(), name)
    if not os.path.exists(p):
        return None
    with open(p, "r", encoding="utf-8") as f:
        return f.read()


def _sp_upload_text(name: str, text: str) -> None:
    base = _local_db_dir()
    os.makedirs(base, exist_ok=True)
    tmp = os.path.join(base, f".{name}.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, os.path.join(base, name))


def _load_json_list(name: str) -> List[Dict[str, Any]]:
    txt = _sp_download_text(name)
    if not txt:
        return []
    try:
        return json.loads(txt)
    except Exception:
        return []


_PERIOD_RGX = re.compile(r"^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}$", re.I)


def _lib_subpath(doc_lib: str) -> str:
    s = doc_lib.strip("/ ")
    s_lower = s.lower()
    if s_lower == "shared documents":
        return ""
    prefix = "shared documents/"
    if s_lower.startswith(prefix):
        return s[len(prefix):]
    return s


def _periods_local() -> List[str]:
    if not CACHE_DIR.exists():
        return []
    return sorted(
        [p.name for p in CACHE_DIR.iterdir() if p.is_dir() and _PERIOD_RGX.match(p.name)],
        key=lambda s: (s[-2:], "JanFebMarAprMayJunJulAugSepOctNovDec".find(s[:3])),
        reverse=True,
    )


def _periods_sharepoint() -> List[str]:
    token = get_access_token()
    lib_rel = _lib_subpath(settings.sp_doc_lib)
    items = list_files(token, lib_rel) if lib_rel else list_files(token, "")
    periods = []
    for it in items:
        name = (it.get("name") or it.get("displayName") or "").strip()
        if name and _PERIOD_RGX.match(name):
            periods.append(name.title())
    periods.sort(key=lambda s: s[-2:] + s[:3], reverse=True)
    return periods


def _sync_period_to_cache(period: str) -> dict:
    """
    Pull <SP_DOC_LIB>/<period>/ into <DATA_CACHE_DIR>/<period> and list results.
    """
    if not _PERIOD_RGX.match(period):
        raise HTTPException(status_code=400, detail="Invalid period format. Use e.g. Jul-25")

    # download into cache
    s = Syncer(local_base=str(CACHE_DIR), doc_lib=settings.sp_doc_lib)
    downloaded = s.sync_period(period)

    # list the local cache folder after sync
    local_dir = CACHE_DIR / period
    files = []
    if local_dir.exists():
        files = sorted([p.name for p in local_dir.iterdir() if p.is_file()])

    LAST_SYNC_TIMESTAMP = datetime.now()

    return {
        "sp_doc_lib": settings.sp_doc_lib,
        "period": period,
        "cache_dir": str(local_dir),
        "downloaded": downloaded,
        "local_files_now": files,
    }


def _save_json_list(name: str, data: List[Dict[str, Any]]) -> None:
    _sp_upload_text(name, json.dumps(data, ensure_ascii=False, indent=2))


def load_user_groups() -> List[Dict[str, Any]]:
    return _load_json_list(GROUP_USER_FILE)


def save_user_groups(items: List[Dict[str, Any]]):
    _save_json_list(GROUP_USER_FILE, items)


def load_entity_groups() -> List[Dict[str, Any]]:
    return _load_json_list(GROUP_ENTITY_FILE)


def save_entity_groups(items: List[Dict[str, Any]]):
    _save_json_list(GROUP_ENTITY_FILE, items)


# =============================================================================
# Roles & rules
# =============================================================================
ADMIN_ROLE = "admin"
SUPER_ADMIN = "b.morampudi@hde.nl"

ROLES = [
    ADMIN_ROLE,
    "Entity Controller",
    "GBS Team",
    "Divisional Controller",
    "Regional Controller",
    "Zone Controller",
    "FP&A",
    "Others",
]

STATUS_RULES = {
    "respond_can_set": ["Submitted"],
    "zone_can_set": ["Complete", "Accept", "Rollforward"],
    "sentback_can_set_by": ["Divisional Controller", "Regional Controller"],
}


# =============================================================================
# Models
# =============================================================================
class UserModel(BaseModel):
    email: EmailStr
    first: str = ""
    last: str = ""
    role: str = ADMIN_ROLE
    entities: List[str] = Field(default_factory=list)
    entity_groups: List[str] = Field(default_factory=list)
    password_hash: str = ""
    force_reset: bool = False
    last_login_at: Optional[str] = None
    is_active: bool = True


class PendingChange(BaseModel):
    id: str
    action: Literal["create", "update", "delete", "assign_rights", "change_role", "reset_password"]
    target_email: EmailStr
    payload: Dict[str, Any] = Field(default_factory=dict)
    requested_by: EmailStr
    requested_at: str
    approved_by: Optional[EmailStr] = None
    approved_at: Optional[str] = None
    rejected_by: Optional[EmailStr] = None
    rejected_at: Optional[str] = None
    reason: Optional[str] = None


class AuditEntry(BaseModel):
    id: str
    actor: EmailStr
    action: str
    target_email: Optional[EmailStr] = None
    payload: Dict[str, Any] = Field(default_factory=dict)
    at: str


# pending + audit stores
def load_pending() -> List[PendingChange]:
    return [PendingChange(**p) for p in _load_json_list(PENDING_FILE)]


def save_pending(items: List[PendingChange]):
    _save_json_list(PENDING_FILE, [p.model_dump() for p in items])


def load_audit() -> List[AuditEntry]:
    return [AuditEntry(**a) for a in _load_json_list(AUDIT_FILE)]


def append_audit(entry: AuditEntry):
    all_ = load_audit()
    all_.append(entry)
    _save_json_list(AUDIT_FILE, [x.model_dump() for x in all_])


def now_iso() -> str:
    return datetime.utcnow().isoformat(timespec="seconds") + "Z"


# =============================================================================
# Utilities
# =============================================================================
def generate_temp_password(length: int = 12) -> str:
    alphabet = string.ascii_letters + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(length))


def _unique_email_or_409(email: str):
    if any(u["email"].lower() == email.lower() for u in load_users()):
        raise HTTPException(status_code=409, detail="Email already exists")


# ---- Access helpers (NO imports from routers here) ---------------------------
def allowed_entities_for(email: str) -> list[str]:
    """
    Returns a sorted list of entity codes the user can access,
    combining direct entities + those expanded from entity groups.
    """
    users = [UserModel(**u) for u in load_users()]
    egs = load_entity_groups()
    eg_entities = {g["name"]: set(g.get("entities", [])) for g in egs}

    u = next((x for x in users if (x.email or "").lower() == (email or "").lower()), None)
    if not u:
        return []
    ent: Set[str] = set(u.entities or [])
    for g in (u.entity_groups or []):
        ent |= eg_entities.get(g, set())
    return sorted(ent)


class AdminHeaderError(HTTPException):
    def __init__(self):
        super().__init__(status_code=status.HTTP_403_FORBIDDEN, detail="Administrator privileges required")


# Replace _resolve_admin_email_from_request with:
def _resolve_admin_email_from_request(request: Request) -> str | None:
    email = (request.headers.get("X-User-Email") or request.cookies.get("user_email") or "").strip().lower()
    return email or None

def get_current_admin_email(request: Request) -> str:
    email = _resolve_admin_email_from_request(request)
    if not email:
        # No identity => 401/403 instead of defaulting to Bobby
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing admin identity")
    users = load_users()
    user = next((u for u in users if (u.get("email","").lower() == email)), None)
    if user and (user.get("role","").lower() == "admin") and bool(user.get("is_active", True)):
        return email
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required")

# =============================================================================
# Meta / Users
# =============================================================================
@router.get("/meta")
def meta(_admin=Depends(get_current_admin_email)):
    entities: List[Dict[str, str]] = []
    entities_error: Optional[str] = None

    try:
        cache_path = Path(settings.cache_path) / "Entities.xlsx"
        if not cache_path.exists():
            entities_error = (
                f"'Entities.xlsx' not found in local cache. Use 'Sync Entities' to pull it "
                f"from SharePoint (doc library: {settings.sp_doc_lib})."
            )
        else:
            import pandas as pd
            df = pd.read_excel(cache_path)
            cols = {str(c).strip().lower(): c for c in df.columns}
            code_col = cols.get("code") or cols.get("entity") or cols.get("Entity Number") or cols.get("entity number")
            name_col = cols.get("name") or cols.get("entity name")
            if not code_col:
                raise ValueError("Missing 'Code' (or 'Entity') column")
            if not name_col:
                name_col = None
            for _, r in df.iterrows():
                code = str(r.get(code_col) or "").strip()
                name = str(r.get(name_col) or "").strip() if name_col else ""
                if code:
                    entities.append({"code": code, "name": name})
            if not entities and not entities_error:
                entities_error = "Entities.xlsx loaded but contained no valid codes."
    except Exception as e:
        entities_error = f"Failed to read 'Entities.xlsx' from cache: {e}"

    return {
        "roles": ROLES,
        "status_rules": STATUS_RULES,
        "entities": entities,
        "entities_error": entities_error,
        "super_admin": SUPER_ADMIN,
        "admins_count": len([u for u in load_users() if (u.get("role") or '').lower() == ADMIN_ROLE]),
    }


@router.get("/users", response_model=List[UserModel])
def get_users(_admin=Depends(get_current_admin_email)):
    raw = load_users()
    return [UserModel(**u) for u in raw]


# =============================================================================
# Propose (single-admin auto-approve + temp password on create/reset)
# =============================================================================
class ProposePayload(BaseModel):
    action: Literal[
        "create", "update", "delete",
        "assign_rights", "change_role", "reset_password",
        "create_user", "update_user", "delete_user"
    ]
    payload: Dict[str, Any] = Field(default_factory=dict)  # must include email for create/update/delete


def _apply_change_generic(action: str, payload: Dict[str, Any], *, include_temp_password: bool = False) -> Dict[str, Any]:
    a = action.lower()
    if a.endswith("_user"):
        a = a[:-5]

    users = [UserModel(**u) for u in load_users()]
    idx = next((i for i, u in enumerate(users) if u.email.lower() == (payload.get("email", "").lower())), None)

    if a == "create":
        email = (payload["email"] or "").strip().lower()
        _unique_email_or_409(email)
        temp_password = generate_temp_password()
        password_hash = bcrypt.hashpw(temp_password.encode(), bcrypt.gensalt()).decode()
        users.append(UserModel(
            email=email,
            first=payload.get("first") or payload.get("first_name") or "",
            last=payload.get("last") or payload.get("last_name") or "",
            role=payload.get("role") or "Entity Controller",
            entities=payload.get("entities") or [],          # use `or []`
            entity_groups=payload.get("entity_groups") or [],# use `or []`
            password_hash=password_hash,
            force_reset=True,
        ))

        save_users([u.model_dump() for u in users])
        resp = {"message": "User created"}
        if include_temp_password:
            resp["temp_password"] = temp_password
        return resp

    if a == "update":
        if idx is None:
            raise HTTPException(404, "User not found")
        u = users[idx]
        if "entities" in payload:
            u.entities = payload.get("entities") or []
        if "entity_groups" in payload:
            u.entity_groups = payload.get("entity_groups") or []
        if "first" in payload:
            u.first = payload["first"]
        if "last" in payload:
            u.last = payload["last"]
        if "role" in payload:
            role = payload["role"]
            if role not in ROLES:
                raise HTTPException(400, "Unknown role")
            u.role = role
        save_users([u.model_dump() for u in users])
        return {"message": "User updated"}

    if a == "delete":
        if idx is None:
            raise HTTPException(404, "User not found")
        if users[idx].email.lower() == SUPER_ADMIN.lower():
            raise HTTPException(400, "Default admin cannot be deleted")
        users.pop(idx)
        save_users([u.model_dump() for u in users])
        return {"message": "User deleted"}

    if a == "change_role":
        if idx is None:
            raise HTTPException(404, "User not found")
        role = payload.get("role")
        if role not in ROLES:
            raise HTTPException(400, "Unknown role")
        users[idx].role = role
        save_users([u.model_dump() for u in users])
        return {"message": "Role updated"}

    if a == "assign_rights":
        if idx is None:
            raise HTTPException(404, "User not found")
        users[idx].entities = payload.get("entities") or []         # ✅ coerce
        users[idx].entity_groups = payload.get("entity_groups") or []  # ✅ coerce
        save_users([u.model_dump() for u in users])
        return {"message": "Rights updated"}


    if a == "reset_password":
        if idx is None:
            raise HTTPException(404, "User not found")
        temp_password = generate_temp_password()
        password_hash = bcrypt.hashpw(temp_password.encode(), bcrypt.gensalt()).decode()
        users[idx].password_hash = password_hash
        users[idx].force_reset = True
        save_users([u.model_dump() for u in users])
        resp = {"message": "Password reset initiated"}
        if include_temp_password:
            resp["temp_password"] = temp_password
        return resp

    raise HTTPException(400, f"Unsupported action {action}")


@router.post("/users/propose")
async def users_propose(change: ProposePayload, admin_email: str = Depends(get_current_admin_email)):
    try:
        payload = dict(change.payload or {})
        if "email" not in payload and "target_email" in payload:
            payload["email"] = payload["target_email"]
        if not (payload.get("email") or "").strip():              # guard
            raise HTTPException(status_code=400, detail="Missing target email")

        action = (change.action or "").strip()
        include_pw = action.lower().startswith("create") or action.lower() == "reset_password"
        res = _apply_change_generic(action, payload, include_temp_password=include_pw)

        audit_payload = dict(payload)
        if "temp_password" in res:
            audit_payload["temp_password"] = res["temp_password"]

        append_audit(AuditEntry(
            id=str(uuid.uuid4()),
            actor=admin_email,
            action=f"auto-approved:{action}",
            target_email=payload.get("email"),
            payload=audit_payload,
            at=now_iso(),
        ))

        return {
            "id": None,
            "action": action,
            "payload": payload,
            "requested_by": admin_email,
            "requested_at": now_iso(),
            "status": "approved",
            "approved_by": admin_email,
            "approved_at": now_iso(),
            "message": res.get("message", "Change applied"),
            **({"temp_password": res["temp_password"]} if "temp_password" in res else {}),
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid request: {e}")



# =============================================================================
# Pending / Decide
# =============================================================================
@router.get("/pending", response_model=List[PendingChange])
def list_pending(_admin=Depends(get_current_admin_email)):
    return load_pending()


class Decision(BaseModel):
    id: str
    approve: bool


@router.post("/pending/decide")
def decide_change(body: Decision, admin_email=Depends(get_current_admin_email)):
    pend = load_pending()
    i = next((k for k, p in enumerate(pend) if p.id == body.id), None)
    if i is None:
        raise HTTPException(status_code=404, detail="Pending change not found")

    ch = pend[i]
    # Require another admin to approve (not the submitter)
    if ch.requested_by.lower() == admin_email.lower():
        raise HTTPException(status_code=400, detail="Another admin must approve")

    temp_password: Optional[str] = None
    if body.approve:
        include_pw = ch.action.lower().startswith("create") or ch.action.lower() == "reset_password"
        res = _apply_change_generic(ch.action, {**ch.payload, "email": ch.target_email}, include_temp_password=include_pw)
        temp_password = res.get("temp_password")

    # Remove from pending
    save_pending([p for p in pend if p.id != ch.id])

    # Audit
    audit_payload = dict(ch.payload)
    if body.approve and temp_password:
        audit_payload["temp_password"] = temp_password

    append_audit(AuditEntry(
        id=str(uuid.uuid4()),
        actor=admin_email,
        action=("approve:" if body.approve else "reject:") + ch.action,
        target_email=ch.target_email,
        payload=audit_payload,
        at=now_iso(),
    ))

    resp: Dict[str, Any] = {"ok": True, "message": "Approved" if body.approve else "Rejected"}
    if body.approve and temp_password:
        resp["temp_password"] = temp_password
    return resp


# =============================================================================
# Groups & Rights view
# =============================================================================
@router.get("/groups")
def list_groups(_admin=Depends(get_current_admin_email)):
    return {"user_groups": load_user_groups(), "entity_groups": load_entity_groups()}


class NewUserGroup(BaseModel):
    name: str
    members: List[EmailStr] = []


@router.post("/user-groups")
def create_user_group(body: NewUserGroup, admin_email=Depends(get_current_admin_email)):
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(400, "Group name required")

    # ✅ No two groups (of any type) may share the same name (trimmed, case-insensitive)
    norm = name.lower()
    if any((g.get("name", "").strip().lower() == norm) for g in load_user_groups()):
        raise HTTPException(409, "A group with this name already exists")
    if any((g.get("name", "").strip().lower() == norm) for g in load_entity_groups()):
        raise HTTPException(409, "A group with this name already exists")

    ugs = load_user_groups()
    ugs.append({"id": str(uuid.uuid4()), "name": name, "members": body.members})
    save_user_groups(ugs)
    append_audit(AuditEntry(id=str(uuid.uuid4()), actor=admin_email, action="create_user_group",
                            payload={"name": name, "members": body.members}, at=now_iso()))
    return {"message": "User group created"}


class NewEntityGroup(BaseModel):
    name: str
    entities: List[str] = []


@router.post("/entity-groups")
def create_entity_group(body: NewEntityGroup, admin_email=Depends(get_current_admin_email)):
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(400, "Group name required")

    # ✅ No two groups (of any type) may share the same name (trimmed, case-insensitive)
    norm = name.lower()
    if any((g.get("name", "").strip().lower() == norm) for g in load_entity_groups()):
        raise HTTPException(409, "A group with this name already exists")
    if any((g.get("name", "").strip().lower() == norm) for g in load_user_groups()):
        raise HTTPException(409, "A group with this name already exists")

    egs = load_entity_groups()
    egs.append({"id": str(uuid.uuid4()), "name": name, "entities": body.entities})
    save_entity_groups(egs)
    append_audit(AuditEntry(id=str(uuid.uuid4()), actor=admin_email, action="create_entity_group",
                            payload={"name": name, "entities": body.entities}, at=now_iso()))
    return {"message": "Entity group created"}


@router.get("/rights/view")
def view_rights(_admin=Depends(get_current_admin_email)):
    users = [UserModel(**u) for u in load_users()]
    ugs = load_user_groups()
    egs = load_entity_groups()
    ug_members = {g["name"]: set(g.get("members", [])) for g in ugs}
    eg_entities = {g["name"]: set(g.get("entities", [])) for g in egs}
    # by user
    by_user = []
    for u in users:
        groups_for_user = sorted([g for g, members in ug_members.items() if u.email in members])
        ent = set(u.entities or [])
        for g in (u.entity_groups or []):
            ent |= eg_entities.get(g, set())
        by_user.append({
            "user_name": f"{u.first} {u.last}".strip(),
            "email": u.email,
            "user_groups": groups_for_user,
            "entities": sorted(ent),
        })
    # by entity/group
    by_entity_map: Dict[str, set] = {}
    for u in users:
        for e in (u.entities or []):
            by_entity_map.setdefault(e, set()).add(u.email)
        for g in (u.entity_groups or []):
            for e in eg_entities.get(g, set()):
                by_entity_map.setdefault(e, set()).add(u.email)
        for g in (u.entity_groups or []):
            by_entity_map.setdefault(f"{g} (group)", set()).add(u.email)
    by_entity = [{"entity_or_group": k, "users_or_groups": sorted(list(v))} for k, v in sorted(by_entity_map.items())]
    return {"by_user": by_user, "by_entity": by_entity}


class UpdateUserGroup(BaseModel):
    id: str
    members: List[EmailStr]


@router.put("/user-groups/{group_id}")
def update_user_group(group_id: str, body: UpdateUserGroup, admin_email=Depends(get_current_admin_email)):
    groups = load_user_groups()
    for g in groups:
        if g["id"] == group_id:
            g["members"] = body.members
            save_user_groups(groups)
            append_audit(AuditEntry(
                id=str(uuid.uuid4()), actor=admin_email,
                action="update_user_group", payload=g, at=now_iso()
            ))
            return {"message": "User group updated"}
    raise HTTPException(404, "Group not found")


class UpdateEntityGroup(BaseModel):
    id: str
    entities: List[str]


@router.put("/entity-groups/{group_id}")
def update_entity_group(group_id: str, body: UpdateEntityGroup, admin_email=Depends(get_current_admin_email)):
    groups = load_entity_groups()
    for g in groups:
        if g["id"] == group_id:
            g["entities"] = body.entities
            save_entity_groups(groups)
            append_audit(AuditEntry(
                id=str(uuid.uuid4()), actor=admin_email,
                action="update_entity_group", payload=g, at=now_iso()
            ))
            return {"message": "Entity group updated"}
    raise HTTPException(404, "Group not found")


@router.delete("/user-groups/{group_id}")
def delete_user_group(group_id: str, admin_email=Depends(get_current_admin_email)):
    groups = load_user_groups()
    idx = next((i for i, g in enumerate(groups) if g.get("id") == group_id), None)
    if idx is None:
        raise HTTPException(404, "Group not found")
    deleted = groups.pop(idx)
    save_user_groups(groups)

    append_audit(AuditEntry(
        id=str(uuid.uuid4()), actor=admin_email,
        action="delete_user_group", payload={"id": group_id, "name": deleted.get("name")}, at=now_iso()
    ))
    return {"message": "User group deleted"}


@router.delete("/entity-groups/{group_id}")
def delete_entity_group(group_id: str, admin_email=Depends(get_current_admin_email)):
    groups = load_entity_groups()
    idx = next((i for i, g in enumerate(groups) if g.get("id") == group_id), None)
    if idx is None:
        raise HTTPException(404, "Group not found")

    deleted = groups.pop(idx)
    save_entity_groups(groups)

    # Optional cleanup: remove this entity-group name from any users' entity_groups
    users = [UserModel(**u) for u in load_users()]
    name = (deleted.get("name") or "").strip()
    if name:
        changed = False
        for u in users:
            if name in (u.entity_groups or []):
                u.entity_groups = [g for g in u.entity_groups if g != name]
                changed = True
        if changed:
            save_users([u.model_dump() for u in users])

    append_audit(AuditEntry(
        id=str(uuid.uuid4()), actor=admin_email,
        action="delete_entity_group", payload={"id": group_id, "name": name}, at=now_iso()
    ))
    return {"message": "Entity group deleted"}


@router.get("/periods")
def admin_list_periods(_admin=Depends(get_current_admin_email)) -> Dict[str, Any]:
    """
    For the UI to know which periods exist both locally and in SharePoint.
    """
    local = _periods_local()
    remote = _periods_sharepoint()
    return {
        "local_periods": local,
        "sharepoint_periods": remote,
        "latest_sharepoint": (remote[0] if remote else None),
        "latest_local": (local[0] if local else None),
    }


@router.post("/sharepoint/sync")
def admin_sync_period(period: str, _admin=Depends(get_current_admin_email)):
    """
    Manually sync a specific period from SharePoint to the local cache.
    Call with: POST /admin/sharepoint/sync?period=Aug-25
    """
    return {"ok": True, **_sync_period_to_cache(period)}


@router.post("/sharepoint/sync-latest")
def admin_sync_latest(_admin=Depends(get_current_admin_email)):
    """
    Find latest period visible in SharePoint and sync it.
    Call with: POST /admin/sharepoint/sync-latest
    """
    token = get_access_token()
    lib_rel = _lib_subpath(settings.sp_doc_lib)
    items = list_files(token, lib_rel) if lib_rel else list_files(token, "")
    period_folders = []
    for it in items:
        name = (it.get("name") or it.get("displayName") or "").strip()
        if name and _PERIOD_RGX.match(name):
            period_folders.append(name)

    if not period_folders:
        raise HTTPException(status_code=404, detail="No period folders found in SharePoint.")

    period_folders.sort(key=lambda s: s[-2:] + s[:3], reverse=True)  # crude sort by YY+Mon
    period = period_folders[0]
    return {"ok": True, **_sync_period_to_cache(period)}


@router.post("/sync/entities")
def sync_entities_to_cache(_admin=Depends(get_current_admin_email)):
    try:
        from ..services.sharepoint_client import download_file_as_bytesio, _lib_subpath
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"SharePoint client missing: {e}")

    try:
        lib_rel = _lib_subpath(settings.sp_doc_lib)  # e.g. "Dashboard data/Input"
        sp_rel = f"{lib_rel}/Entities.xlsx" if lib_rel else "Entities.xlsx"
        bio = download_file_as_bytesio(sp_rel)        # <— use the BytesIO-returning function
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to fetch from SharePoint: {e}")

    cache_path = Path(settings.cache_path) / "Entities.xlsx"
    tmp = cache_path.with_suffix(".tmp")
    tmp.write_bytes(bio.getvalue())                  # <— write the buffer
    tmp.replace(cache_path)
    return {"ok": True, "path": str(cache_path)}


# =============================================================================
# Audit + export
# =============================================================================
@router.get("/audit")
def get_audit(_admin=Depends(get_current_admin_email)):
    return [a.model_dump() for a in load_audit()]


@router.get("/audit/export")
def export_audit(format: Literal["xlsx", "csv", "pdf"] = "xlsx", _admin=Depends(get_current_admin_email)):
    import pandas as pd
    from fastapi.responses import StreamingResponse, Response
    df = pd.DataFrame([a.model_dump() for a in load_audit()])

    if format == "csv":
        buf = io.StringIO()
        df.to_csv(buf, index=False)
        buf.seek(0)
        return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                                 headers={"Content-Disposition": "attachment; filename=admin_audit.csv"})

    if format == "xlsx":
        buf = io.BytesIO()
        with pd.ExcelWriter(buf, engine="openpyxl") as xl:
            df.to_excel(xl, index=False, sheet_name="Audit")
        buf.seek(0)
        return StreamingResponse(buf, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                 headers={"Content-Disposition": "attachment; filename=admin_audit.xlsx"})

    # pdf
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.pdfgen import canvas
        from io import BytesIO

        buff = BytesIO()
        c = canvas.Canvas(buff, pagesize=A4)
        w, h = A4
        y = h - 40
        c.setFont("Helvetica-Bold", 14)
        c.drawString(40, y, "Admin Audit Log")
        y -= 20
        c.setFont("Helvetica", 9)
        for _, row in df.iterrows():
            line = f"{row.get('at','')} | {row.get('action','')} | actor={row.get('actor','')} | target={row.get('target_email','')}"
            if y < 60:
                c.showPage(); y = h - 40; c.setFont("Helvetica", 9)
            c.drawString(40, y, line); y -= 12
        c.showPage(); c.save()
        pdf = buff.getvalue(); buff.close()
        return Response(pdf, media_type="application/pdf",
                        headers={"Content-Disposition": "attachment; filename=admin_audit.pdf"})
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"PDF export failed: {e}")


# --- Access scope resolver + self-rights debug endpoint -----------------------
def _resolve_entities_for_user_email(email: str) -> Set[str]:
    """
    Expand a user's entities by also including entities from their named entity_groups.
    """
    users = [UserModel(**u) for u in load_users()]
    u = next((x for x in users if x.email.lower() == email.lower()), None)
    if not u:
        return set()

    ent: Set[str] = set(u.entities or [])
    eg_map = {g["name"]: set(g.get("entities", [])) for g in load_entity_groups()}  # uses admin.py store
    for g in (u.entity_groups or []):
        ent |= eg_map.get(g, set())
    return ent


@router.get("/rights/me")
def rights_me(user: UserCtx = Depends(get_user_ctx)):
    """
    Helper for UI/debug: show effective entities for the current user.
    """
    return {
        "email": user.email,
        "role": user.role,
        "entities": sorted(_resolve_entities_for_user_email(user.email)),
    }


@router.get("/debug/inputs")
def debug_inputs(period: str = Query(..., description="e.g. Jul-25"), _admin=Depends(get_current_admin_email)):
    # read ONLY from the configured cache dir (SharePoint sync target)
    cache_base = Path(settings.data_cache_dir)  # set via DATA_CACHE_DIR in .env
    folder = cache_base / period

    def _latest_file_in(folder: Path):
        if not folder.exists():
            return None
        xlsxs = sorted(folder.glob("*.xlsx"), key=lambda p: p.stat().st_mtime, reverse=True)
        return xlsxs[0] if xlsxs else None

    files = [p.name for p in folder.glob("*") if p.is_file()] if folder.exists() else []
    latest = _latest_file_in(folder) if folder.exists() else None
    return {
        "local_cache_base": str(cache_base),
        "period_folder": str(folder),
        "period_folder_exists": folder.exists(),
        "files_in_period_folder": files,
        "latest_file_loader_would_use": (str(latest) if latest else None),
    }


@router.get("/debug/sharepoint")
def debug_sharepoint(period: str = Query(..., description="e.g. Jul-25"), _admin=Depends(get_current_admin_email)):
    token = get_access_token()
    lib_rel = _lib_subpath(settings.sp_doc_lib)  # "Dashboard data/Input"
    folder_rel = "/".join([p for p in [lib_rel, period] if p])  # "Dashboard data/Input/Jul-25"

    try:
        items = list_files(token, folder_rel)
        names = [
            i.get("name") or i.get("fileName") or i.get("displayName")
            for i in items
            if not (i.get("folder") or i.get("type") == "folder")
        ]
        return {
            "sp_doc_lib": settings.sp_doc_lib,
            "drive_relative_folder": folder_rel,
            "total_items_returned": len(items),
            "file_names": names,
        }
    except Exception as e:
        return {
            "sp_doc_lib": settings.sp_doc_lib,
            "drive_relative_folder": folder_rel,
            "error": str(e),
        }
