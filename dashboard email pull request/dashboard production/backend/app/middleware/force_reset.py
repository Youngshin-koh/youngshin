# app/middleware/force_reset.py
from __future__ import annotations

from typing import Callable, Optional, List, Dict, Any
from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware
import json
import os

"""
ForceResetMiddleware (Bearer-free)

- Does NOT read Authorization/Bearer or any tokens.
- If the frontend provides an informational header X-User-Email, we check the local users store.
- If that user has force_reset set truthy, we block with 403 for all non-auth pages.

Notes:
- Keep CORS allow_headers to include "X-User-Email" if you want to use this signal.
- If X-User-Email is not sent, this middleware is effectively a no-op (passes through).
"""

# ---------------------------------------------------------------------------
# Lightweight users loader (no auth/token logic here)
# ---------------------------------------------------------------------------
def _load_users_from_json() -> list[dict[str, Any]]:
    DATA_DIR = os.getenv("DATA_DIR", "data")
    USERS_F = os.path.join(DATA_DIR, "users.json")
    os.makedirs(DATA_DIR, exist_ok=True)
    if not os.path.exists(USERS_F):
        with open(USERS_F, "w", encoding="utf-8") as f:
            json.dump([], f)
        return []
    try:
        with open(USERS_F, "r", encoding="utf-8") as f:
            return json.load(f) or []
    except Exception:
        return []

try:
    # Prefer your real loader if available
    from ..services.auth_service import load_users  # type: ignore
except Exception:
    load_users = _load_users_from_json  # fallback


# ---------------------------------------------------------------------------
# Paths that should never be blocked by force-reset
# ---------------------------------------------------------------------------
ALLOW_PATHS = {
    "/auth/login",
    "/auth/change_password",   # underscore variant
    "/auth/change-password",   # dash variant
    "/docs",
    "/redoc",
    "/openapi.json",
}

# ---------------------------------------------------------------------------
# Middleware
# ---------------------------------------------------------------------------
class ForceResetMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: Callable[[Request], Response]) -> Response:
        path = request.url.path

        # Always allow auth/docs/openapi/static assets
        if path in ALLOW_PATHS or path.startswith("/static/"):
            return await call_next(request)

        # No Bearer/JWT handling. Optionally use X-User-Email as a non-auth signal.
        email = (request.headers.get("X-User-Email") or "").strip()
        if not email:
            # No user context provided -> pass through
            return await call_next(request)

        # Check local users store for force_reset flag
        try:
            users = load_users()
        except Exception:
            users = []

        u = next((x for x in users if (str(x.get("email", "")).lower() == email.lower())), None)
        if not u:
            return await call_next(request)

        must_reset = str(u.get("force_reset") or u.get("must_reset") or "").strip().lower() in ("1", "true", "yes", "y", "t")
        if must_reset:
            # Block anything except explicit password-change endpoints
            if not path.startswith("/auth/"):
                body = json.dumps({"code": "PASSWORD_RESET_REQUIRED", "message": "Password reset required."})
                return Response(status_code=403, content=body, media_type="application/json")

        return await call_next(request)
