# backend/app/main.py
from __future__ import annotations

import os
import logging
from contextlib import asynccontextmanager
from typing import Any, Dict

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.openapi.utils import get_openapi
from app.utils.config import settings

# -----------------------------------------------------------------------------
# -----------------------------------------------------------------------------
# App lifecycle & startup logging
# -----------------------------------------------------------------------------
log = logging.getLogger("startup")

ATTACHMENTS_PATH = str(settings.data_path() / "attachments")
os.makedirs(ATTACHMENTS_PATH, exist_ok=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    log.warning("DATA_CACHE_DIR=%s", settings.data_cache_dir)
    log.warning("SP_DOC_LIB=%s", settings.sp_doc_lib)
    yield


app = FastAPI(
    title="HD Dashboard API",
    version="0.1.0",
    openapi_url="/openapi.json",
    docs_url=None,  # we'll serve a custom Swagger UI without auth button
    lifespan=lifespan,
)

# -----------------------------------------------------------------------------
# CORS
# -----------------------------------------------------------------------------
DEV_ORIGINS = [
    "http://localhost:5173",
    "https://aquilahd.azurewebsites.net",
    "https://aquilahd.azurewebsites.net/",
]
_env = os.getenv("FRONTEND_ORIGINS")
if _env:
    DEV_ORIGINS.extend([o.strip() for o in _env.split(",") if o.strip()])

app.add_middleware(
    CORSMiddleware,
    allow_origins=DEV_ORIGINS or ["*"],
    allow_credentials=True,  # REQUIRED so cookies flow cross-site
    allow_methods=["*"],
    # Keep "*" and include Authorization so FE can send tokens/headers if it wants
    allow_headers=["*", "Authorization", "Content-Type", "X-Requested-With", "X-User-Email"],
)

# -----------------------------------------------------------------------------
# Optional force-reset middleware (no-op for auth)
# -----------------------------------------------------------------------------
ENFORCE_RESET = os.getenv("FORCE_RESET_ENFORCE", "0") == "1"
if ENFORCE_RESET:
    try:
        from app.middleware.force_reset import ForceResetMiddleware  # type: ignore
        app.add_middleware(ForceResetMiddleware)
    except Exception:
        pass

@app.middleware("http")
async def noop_middleware(request: Request, call_next):
    # Intentionally NO auth logic here; preserves middleware ordering
    return await call_next(request)

# -----------------------------------------------------------------------------
# Static attachments
# -----------------------------------------------------------------------------
app.mount("/attachments", StaticFiles(directory=ATTACHMENTS_PATH), name="attachments")

# -----------------------------------------------------------------------------
# Routers (no global auth dependencies)
# -----------------------------------------------------------------------------
# Keep auth router so /auth/login and /auth/me work.
try:
    from app.routers import auth  # type: ignore
    app.include_router(auth.router)
    # Guard legacy alias if it exists
    if hasattr(auth, "token_router"):
        app.include_router(auth.token_router)
except Exception:
    pass

from app.routers import dashboard, admin, respond, overview  # type: ignore
from app.routers import entities_notify  # type: ignore

# Include without Depends(require_no_force_reset) so the app is open.
app.include_router(dashboard.router)
app.include_router(admin.router)
app.include_router(respond.router)
app.include_router(overview.router)
app.include_router(entities_notify.router)


# -----------------------------------------------------------------------------
# OpenAPI: strip ALL security so Swagger never shows "Authorize"
# -----------------------------------------------------------------------------
_openapi_cache: Dict[str, Any] | None = None

def custom_openapi():
    global _openapi_cache
    if _openapi_cache:
        return _openapi_cache
    schema = get_openapi(title=app.title, version=app.version, routes=app.routes)

    # Remove top-level securitySchemes
    components = schema.get("components", {}) or {}
    if "securitySchemes" in components:
        components.pop("securitySchemes", None)
        schema["components"] = components

    # Remove operation-level security arrays
    for _, methods in (schema.get("paths") or {}).items():
        for _, op in (methods or {}).items():
            if isinstance(op, dict) and "security" in op:
                op.pop("security", None)

    _openapi_cache = schema
    return schema

app.openapi = custom_openapi

# -----------------------------------------------------------------------------
# OpenAPI JSON (public) & Docs (no "Authorize" button)
# -----------------------------------------------------------------------------
@app.get("/openapi.json", include_in_schema=False)
def openapi_json():
    return JSONResponse(app.openapi())

@app.get("/docs", include_in_schema=False)
def custom_swagger_ui():
    return get_swagger_ui_html(
        openapi_url=app.openapi_url,
        title=f"{app.title} — Docs",
        oauth2_redirect_url=None,
    )

# -----------------------------------------------------------------------------
# Welcome & Health
# -----------------------------------------------------------------------------
@app.get("/", include_in_schema=False)
def root():
    return HTMLResponse(
        """
        <h2>HD Dashboard API</h2>
        <p>Welcome to the HD Dashboard backend API (no global auth).</p>
        <ul>
          <li><a href="/docs">📜 Swagger UI Docs</a></li>
          <li><a href="/health">💓 Health Check</a></li>
        </ul>
        """,
    )

@app.get("/health")
def health():
    return {"ok": True}
