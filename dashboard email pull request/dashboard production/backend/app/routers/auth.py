# backend/app/routers/auth.py
from __future__ import annotations

from typing import Any, Dict, List, Optional

import os
import json
import bcrypt

from fastapi import APIRouter, HTTPException, Request, status, Form, Depends
from fastapi.security import OAuth2PasswordRequestForm
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.services.auth_service import (
    authenticate_user,
    create_access_token,      # kept for backward-compat response shape
    get_user_by_email,
)

# If your auth_service also exposes user persistence, use it; otherwise fallback
try:
    from app.services.auth_service import load_users, save_users  # type: ignore
    _HAS_USER_IO = True
except Exception:
    _HAS_USER_IO = False
    USERS_FALLBACK_PATH = os.path.join("data", "users.json")
    os.makedirs("data", exist_ok=True)

    def _read_json(path: str, default):
        if not os.path.exists(path):
            with open(path, "w", encoding="utf-8") as f:
                json.dump(default, f)
            return default
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)

    def _write_json(path: str, data):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)

    def load_users():  # type: ignore
        return _read_json(USERS_FALLBACK_PATH, [])

    def save_users(users):  # type: ignore
        _write_json(USERS_FALLBACK_PATH, users)

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginResponse(BaseModel):
    access_token: str = Field(..., description="JWT access token (legacy/local auth)")
    token_type: str = "bearer"
    email: str


def _resolve_email_from_request(request: Request) -> str:
    """
    No tokens. Identity priority:
      1) X-User-Email header
      2) user_email cookie
      3) (NO dev fallback in production)
    """
    email = (request.headers.get("X-User-Email") or "").strip().lower()
    if email:
        return email

    cookie_email = (request.cookies.get("user_email") or "").strip().lower()
    if cookie_email:
        return cookie_email

    # No dev fallback in production. Require real authentication.
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Unauthenticated: provide a valid user identity (Entra ID token integration pending).",
    )


@router.post("/login", response_model=LoginResponse)
def login(form_data: OAuth2PasswordRequestForm = Depends()):
    """
    Legacy/local password login endpoint.
    (In production we plan to use Entra ID + tokens.)
    """
    user = authenticate_user(form_data.username, form_data.password)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect email or password")

    token = create_access_token({"sub": user["email"]})
    return {"access_token": token, "token_type": "bearer", "email": user["email"]}


@router.get("/me")
def me(request: Request):
    """
    Returns current user info based on request identity (header/cookie).
    """
    email = _resolve_email_from_request(request)
    user = get_user_by_email(email)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return {"email": user.get("email"), "first": user.get("first"), "last": user.get("last"), "role": user.get("role")}


class CreateUserRequest(BaseModel):
    email: str
    first: str = ""
    last: str = ""
    role: str = "user"
    password: str


@router.post("/users")
def create_user(payload: CreateUserRequest, request: Request):
    """
    Create a user in local users.json.
    NOTE: Admin protections should be enforced in production.
    """
    # Very light check: require an existing admin cookie/header identity.
    caller_email = _resolve_email_from_request(request)
    caller = get_user_by_email(caller_email)
    if not caller or caller.get("role") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin only")

    users = load_users()
    if any(u.get("email", "").lower() == payload.email.lower() for u in users):
        raise HTTPException(status_code=400, detail="User already exists")

    password_hash = bcrypt.hashpw(payload.password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    users.append(
        {
            "email": payload.email.lower(),
            "first": payload.first,
            "last": payload.last,
            "role": payload.role,
            "password_hash": password_hash,
        }
    )
    save_users(users)
    return {"ok": True}