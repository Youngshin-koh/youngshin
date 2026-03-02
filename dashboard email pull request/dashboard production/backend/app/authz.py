# backend/app/authz.py
from __future__ import annotations

from typing import Set, Dict, Any, Optional

from fastapi import HTTPException, status, Request

# Use our auth_service primitives (no router imports that cause cycles)
from .services.auth_service import decode_access_token, get_user_by_email, load_users
# We only import *data* helpers from admin that are safe to import
from .routers.admin import load_entity_groups, STATUS_RULES, allowed_entities_for as _allowed_entities_for


# -----------------------------------------------------------------------------
# Helpers
# -----------------------------------------------------------------------------
def _to_bool(v) -> bool:
    s = str(v).strip().lower()
    return s in ("1", "true", "yes", "y", "t")


def _resolve_email_from_request(request: Request) -> Optional[str]:
    """
    Resolve user email without enforcing OAuth2:
      1) X-User-Email header
      2) Authorization: Bearer <jwt>
      3) user_email cookie
      4) ?email=<addr> (debug)
    """
    hdr = (request.headers.get("X-User-Email") or "").strip().lower()
    if hdr:
        return hdr

    authz = (request.headers.get("Authorization") or "").strip()
    if authz.lower().startswith("bearer "):
        token = authz.split(" ", 1)[1]
        try:
            payload = decode_access_token(token)
            sub = (payload.get("sub") or "").strip().lower()
            if sub:
                return sub
        except Exception:
            pass

    email_cookie = (request.cookies.get("user_email") or "").strip().lower()
    if email_cookie:
        return email_cookie

    qp_email = (request.query_params.get("email") or "").strip().lower()
    return qp_email or None


def get_current_user(request: Request) -> Dict[str, Any]:
    """
    Return a normalized user dict derived from header/cookie/Authorization/qp.
    Never raises on missing identity — returns a guest profile instead.
    """
    email = _resolve_email_from_request(request)
    if not email:
        return {
            "email": None,
            "role": "guest",
            "first": "",
            "last": "",
            "name": "Anonymous",
            "force_reset": False,
            "must_reset": False,
        }

    user = get_user_by_email(email) or {}
    # Normalize
    user.setdefault("email", email)
    user.setdefault("role", user.get("role", "user"))

    mr_raw = user.get("force_reset", user.get("must_reset", False))
    mr = _to_bool(mr_raw)
    user["force_reset"] = mr
    user["must_reset"] = mr

    return user


# -----------------------------------------------------------------------------
# Access helpers (local wrappers; do NOT import functions with the same name)
# -----------------------------------------------------------------------------
def allowed_entities_for(user_email: str) -> list[str]:
    """
    Thin wrapper to the admin helper, avoiding circular imports at import-time.
    """
    return _allowed_entities_for(user_email)


def user_has_access_to_entity(user: Dict[str, Any], entity_code: str) -> bool:
    """
    Quick check: does this user have access to `entity_code`?
    Works with the normalized shape returned by get_current_user().
    """
    if not user or not entity_code:
        return False
    email = (user.get("email") or "").strip().lower()
    if not email:
        return False
    return entity_code in set(allowed_entities_for(email))


def resolve_entities_for_user(email: str) -> Set[str]:
    """
    Resolve entities by expanding a user's entity_groups as defined in admin stores.
    """
    users = load_users()
    u = next((x for x in users if (x.get("email", "").lower() == email.lower())), None)
    if not u:
        return set()
    ent: Set[str] = set(u.get("entities") or [])
    eg_map = {g["name"]: set(g.get("entities", [])) for g in load_entity_groups()}
    for g in (u.get("entity_groups") or []):
        ent |= eg_map.get(g, set())
    return ent


# -----------------------------------------------------------------------------
# Status rules
# -----------------------------------------------------------------------------
def is_status_allowed(role: str, to_status: str) -> bool:
    role = (role or "").strip()
    to = (to_status or "").strip()
    if to in (STATUS_RULES.get("respond_can_set") or []):
        return role in ("Entity Controller", "Zone Controller")
    if to in (STATUS_RULES.get("zone_can_set") or []):
        return role in ("Zone Controller",)
    if to == "Sent back":
        allowed_by = set(STATUS_RULES.get("sentback_can_set_by") or [])
        allowed_by.add("Zone Controller")
        return role in allowed_by
    if to == "Submitted":
        return role in ("Entity Controller", "GBS Team", "Zone Controller")
    return False


def enforce_status(role: str, to_status: str) -> None:
    if not is_status_allowed(role, to_status):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{role}' cannot set status to '{to_status}'"
        )


# -----------------------------------------------------------------------------
# Force-reset gate (attach as a dependency to secured routers, if used)
# -----------------------------------------------------------------------------
def require_no_force_reset(
    request: Request,
    user: Dict[str, Any] = None,
):
    """
    Block routes for users with must_reset=True except for a few paths.
    If no identity, treat as guest and allow (no auth enforcement).
    """
    if user is None:
        user = get_current_user(request)

    path = (request.url.path or "")
    if request.method == "OPTIONS":
        return user

    must = bool(user and (user.get("must_reset") or user.get("force_reset")))
    if must:
        if not (
            path.startswith("/auth/")
            or path.startswith("/docs")
            or path.startswith("/openapi.json")
            or path.startswith("/static")
        ):
            raise HTTPException(
                status_code=403,
                detail={"code": "PASSWORD_RESET_REQUIRED", "message": "Password reset required."},
            )
    return user
