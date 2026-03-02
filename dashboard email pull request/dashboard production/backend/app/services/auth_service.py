# backend/app/services/auth_service.py
from __future__ import annotations

import json
import os
from datetime import datetime, timedelta
from typing import Dict, Any, Optional

from jose import jwt, JWTError
from passlib.context import CryptContext
from pathlib import Path

from fastapi import HTTPException, Request, status

from ..utils.config import settings



# ==== CONFIG & CONSTANTS ====
PWD = CryptContext(schemes=["bcrypt"], deprecated="auto")

# Keep JWT support for /auth/login response compatibility
SECRET_KEY = (settings.auth_secret_key or "").strip()
if not SECRET_KEY:
    raise RuntimeError(
        "AUTH_SECRET_KEY is not set. Add AUTH_SECRET_KEY=<a long random string> to your .env "
        "or environment (e.g. Azure App Settings)."
    )

ALGORITHM = (settings.auth_algorithm or "HS256").strip()
ACCESS_TOKEN_EXPIRE_MINUTES = int(settings.access_token_expire_minutes or (60 * 8))

DATA_DIR = settings.data_path()
USERS_JSON = DATA_DIR / "users.json"

DEFAULT_ADMIN = {
    "email": "b.morampudi@hde.nl",
    "first": "Bobby",
    "last": "Morampudi",
    "role": "admin",
    # password: admin123
    "password_hash": PWD.hash("admin123"),
}

# ==== USER DATA MANAGEMENT ====
def _ensure_users():
    """Ensure a users.json exists.

    IMPORTANT (production):
      - We do NOT auto-create a default admin user with a known password.
      - To bootstrap an initial admin, set:
          BOOTSTRAP_ADMIN_EMAIL
          BOOTSTRAP_ADMIN_PASSWORD
        Then the file will be created once. After that, remove the bootstrap env vars.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if USERS_JSON.exists():
        return

    bootstrap_email = (os.getenv("BOOTSTRAP_ADMIN_EMAIL") or "").strip().lower()
    bootstrap_password = (os.getenv("BOOTSTRAP_ADMIN_PASSWORD") or "").strip()

    if not bootstrap_email or not bootstrap_password:
        raise RuntimeError(
            f"{USERS_JSON} does not exist and bootstrap admin env vars are not set. "
            "Create users.json (recommended) or set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD once to bootstrap."
        )

    admin = {
        "email": bootstrap_email,
        "first": os.getenv("BOOTSTRAP_ADMIN_FIRST", "Admin"),
        "last": os.getenv("BOOTSTRAP_ADMIN_LAST", "User"),
        "role": "admin",
        "password_hash": PWD.hash(bootstrap_password),
    }
    with USERS_JSON.open("w", encoding="utf-8") as f:
        json.dump([admin], f, indent=2)

def load_users():
    _ensure_users()
    with USERS_JSON.open("r", encoding="utf-8-sig") as f:
        return json.load(f)
def save_users(users):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with USERS_JSON.open("w", encoding="utf-8") as f:
        json.dump(users, f, indent=2)

def get_user_by_email(email: str) -> dict | None:
    for u in load_users():
        if u.get("email", "").lower() == email.lower():
            return u
    return None

# ==== AUTH LOGIC (passwords + optional JWT) ====
def verify_password(plain: str, hashed: str) -> bool:
    try:
        return PWD.verify(plain, hashed)
    except Exception:
        return False

def authenticate_user(email: str, password: str) -> dict | None:
    u = get_user_by_email(email)
    if not u:
        return None
    if not verify_password(password, u.get("password_hash", "")):
        return None
    return u

def create_access_token(data: Dict[str, Any], expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)

def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")

def _resolve_email_from_request(request: Request) -> str | None:
    email = (request.headers.get("X-User-Email") or "").strip().lower()
    if email:
        return email
    cookie_email = (request.cookies.get("user_email") or "").strip().lower()
    if cookie_email:
        return cookie_email
    state_user = getattr(getattr(request, "state", None), "user", None) or {}
    state_email = (state_user.get("email") or "").strip().lower() if isinstance(state_user, dict) else ""
    return state_email or None

def get_current_user(request: Request) -> dict:
    email = _resolve_email_from_request(request)
    if not email:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthenticated")
    u = get_user_by_email(email)
    if not u:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return u