# backend/scripts/backup_lib.py
from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Dict, Optional, Tuple, List

from app.utils.config import settings  # cache_path (property) & data_path() (method)

# Use your real SharePoint client & Graph helpers
from app.services.sharepoint_client import (
    get_access_token,
    get_site_id,
    upload_file_from_bytesio,   # PUT to Graph path (relative to drive root)
    _lib_subpath,               # normalize "Shared Documents/..." to drive-relative subpath
)

# -------------------------------------------------------------------
# Time helpers
# -------------------------------------------------------------------
UTC = timezone.utc

def iso_stamp(dt: Optional[datetime] = None) -> str:
    # e.g., 2025-07-15T0200Z
    return (dt or datetime.now(UTC)).strftime("%Y-%m-%dT%H%MZ")

def mon_yy(dt: Optional[datetime] = None) -> str:
    # e.g., Jul-25
    return (dt or datetime.now(UTC)).strftime("%b-%y")

# -------------------------------------------------------------------
# SP path helpers (robust joining; preserves spaces/casing)
# -------------------------------------------------------------------
def _norm_sp_segment(seg: str) -> str:
    return str(seg).strip().strip("/")

def sp_join(*parts: str) -> str:
    cleaned = [_norm_sp_segment(p) for p in parts if p is not None and str(p).strip() != ""]
    return "/".join(cleaned)

# -------------------------------------------------------------------
# Config loader
# -------------------------------------------------------------------
@dataclass
class BackupConfig:
    cache_dir: Path        # /home/site/data/input (or similar)
    data_dir: Path         # /home/site/data
    sp_root: str           # drive-root-relative e.g., "Dashboard data/backup"
    monthly_dom: int       # day-of-month (1..31)

def _get_cache_dir() -> Path:
    # settings.cache_path is a Path (ensures directory exists)
    return settings.cache_path

def _get_data_dir() -> Path:
    # settings.data_path() returns a Path (ensures directory exists)
    return settings.data_path()

def load_config() -> BackupConfig:
    cache_dir = _get_cache_dir()
    data_dir  = _get_data_dir()

    # Accepts either:
    #  - "Shared Documents/Dashboard data/backup"
    #  - "Dashboard data/backup"
    #  - "Shared Documents"
    sp_root_env = os.getenv("SP_BACKUP_ROOT")
    if not sp_root_env or not sp_root_env.strip():
        raise RuntimeError("SP_BACKUP_ROOT is not set. Please set it in your environment.")
    sp_root_rel = _lib_subpath(sp_root_env.strip())  # normalize to drive-root-relative

    monthly_dom = int(os.getenv("BACKUP_MONTHLY_DOM", "28"))
    return BackupConfig(cache_dir=cache_dir, data_dir=data_dir, sp_root=sp_root_rel, monthly_dom=monthly_dom)

# -------------------------------------------------------------------
# Incremental state (avoid re-uploading unchanged files)
# -------------------------------------------------------------------
def state_path(cfg: BackupConfig) -> Path:
    return cfg.data_dir / "backup_state.json"

def load_state(cfg: BackupConfig) -> Dict[str, Dict]:
    p = state_path(cfg)
    if p.exists():
        try:
            return json.loads(p.read_text())
        except Exception:
            pass
    return {"files": {}, "live_db": None}

def save_state(cfg: BackupConfig, st: Dict[str, Dict]) -> None:
    tmp = state_path(cfg).with_suffix(".tmp")
    tmp.write_text(json.dumps(st, indent=2))
    tmp.replace(state_path(cfg))

def sha256_of_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def has_changed(p: Path, st: Dict[str, Dict]) -> bool:
    """True if file content changed since last backup (size/mtime/hash)."""
    key = str(p)
    try:
        stat = p.stat()
    except FileNotFoundError:
        return False
    cur = {"size": stat.st_size, "mtime": int(stat.st_mtime)}
    prev = st["files"].get(key)
    if prev and prev.get("size") == cur["size"] and prev.get("mtime") == cur["mtime"]:
        return False
    # Confirm with hash
    cur["sha256"] = sha256_of_file(p)
    if prev and prev.get("sha256") == cur["sha256"]:
        return False
    st["files"][key] = cur
    return True

# -------------------------------------------------------------------
# DB auto-detection (handles responses.db vs Responses.db, etc.)
# -------------------------------------------------------------------
# Normalize any reasonable "period" to Mon-YY (Jul-25)
_PERIOD_RGX = re.compile(r"^[A-Za-z]{3}-\d{2}$")
_YM_RGX     = re.compile(r"^(\d{4})[-/](\d{1,2})$")
_DATE_RGX   = re.compile(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$")
_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]

def _norm_period_label(val: str) -> Optional[str]:
    if not val:
        return None
    s = str(val).strip()
    if _PERIOD_RGX.match(s):
        mon, yy = s.split("-")
        return f"{mon.capitalize()}-{yy}"
    m = _YM_RGX.match(s)
    if m:
        year, mm = int(m.group(1)), int(m.group(2))
        if 1 <= mm <= 12:
            return f"{_MONTHS[mm-1]}-{year % 100:02d}"
    d = _DATE_RGX.match(s)
    if d:
        year, mm = int(d.group(1)), int(d.group(2))
        if 1 <= mm <= 12:
            return f"{_MONTHS[mm-1]}-{year % 100:02d}"
    for fmt in ("%b %Y", "%B %Y"):
        try:
            dt = datetime.strptime(s, fmt)
            return f"{dt.strftime('%b')}-{dt.strftime('%y')}"
        except Exception:
            pass
    return None

def _sqlite_tables(cur: sqlite3.Cursor) -> List[str]:
    rows = cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    return [r[0] for r in rows]

def _cols(cur: sqlite3.Cursor, table: str) -> List[str]:
    rows = cur.execute(f"PRAGMA table_info({table})").fetchall()
    return [r[1] for r in rows]  # name

def _pick_first(cols: List[str], candidates: List[str]) -> Optional[str]:
    lower = {c.lower(): c for c in cols}
    for c in candidates:
        if c.lower() in lower:
            return lower[c.lower()]
    return None

def _db_looks_valid(db_path: Path) -> bool:
    try:
        with sqlite3.connect(str(db_path)) as con:
            cur = con.cursor()
            tables = {t.lower() for t in _sqlite_tables(cur)}
            # heuristics: we expect at least one of these to exist
            expected_any = {"responses", "issues", "attachments", "files", "file_store"}
            return not tables.isdisjoint(expected_any)
    except Exception:
        return False

def _best_existing(paths: List[Path]) -> Optional[Path]:
    existing = [p for p in paths if p.exists()]
    if not existing:
        return None
    # Prefer those that look valid; among them choose latest mtime
    valid = [p for p in existing if _db_looks_valid(p)]
    candidates = valid or existing
    return max(candidates, key=lambda p: p.stat().st_mtime)

def get_live_db_path(cfg: BackupConfig, st: Dict[str, Dict]) -> Optional[Path]:
    # If we remembered a good path last time and it still exists, keep using it
    remembered = st.get("live_db")
    if remembered:
        p = Path(remembered)
        if p.exists() and _db_looks_valid(p):
            return p

    # Try common variants under DATA_DIR
    candidates = [
        cfg.data_dir / "responses.db",
        cfg.data_dir / "Responses.db",
        cfg.data_dir / "response.db",
        cfg.data_dir / "dashboard.db",
    ]
    chosen = _best_existing(candidates)

    # Persist choice for next runs
    st["live_db"] = str(chosen) if chosen else None
    return chosen

# -------------------------------------------------------------------
# Resolve attachment period (queries DB; falls back to current month)
# -------------------------------------------------------------------
def _find_period_from_attachments(cur: sqlite3.Cursor, file_basename: str) -> Optional[str]:
    """
    Direct mapping from an attachments/files table:
      - filename columns: filename, file_name, original_name, name, stored_name, path
      - period columns  : period, month, period_label
    """
    for t in _sqlite_tables(cur):
        if t.lower() not in {"attachments", "attachment", "files", "file_store"}:
            continue
        cols = _cols(cur, t)
        fname_col  = _pick_first(cols, ["filename","file_name","original_name","name","stored_name","path"])
        period_col = _pick_first(cols, ["period","month","period_label"])
        if not fname_col or not period_col:
            continue
        row = cur.execute(
            f"SELECT {period_col} FROM {t} WHERE {fname_col}=? "
            f"UNION SELECT {period_col} FROM {t} WHERE {fname_col} LIKE ? "
            f"ORDER BY 1 DESC LIMIT 1",
            (file_basename, f"%/{file_basename}")
        ).fetchone()
        if row and row[0]:
            return _norm_period_label(str(row[0]))
    return None

def _find_period_via_join(cur: sqlite3.Cursor, file_basename: str) -> Optional[str]:
    """
    If attachments table lacks 'period', try joining to a table that has it.
    We guess a FK like (response_id|issue_id|record_id|submission_id|entry_id).
    """
    tables = _sqlite_tables(cur)

    # Attachments-like table + FK
    attach_tbl = None
    attach_cols = []
    for t in tables:
        if t.lower() in {"attachments", "attachment", "files", "file_store"}:
            attach_tbl, attach_cols = t, _cols(cur, t)
            break
    if not attach_tbl:
        return None

    fname_col = _pick_first(attach_cols, ["filename","file_name","original_name","name","stored_name","path"])
    fk_col    = _pick_first(attach_cols, ["response_id","issue_id","record_id","submission_id","entry_id"])
    if not fname_col or not fk_col:
        return None

    # A table with 'period' and a joinable ID
    target_tbl, target_cols = None, []
    for t in tables:
        cols = _cols(cur, t)
        if _pick_first(cols, ["period","month","period_label"]) and _pick_first(cols, ["id","response_id","issue_id","record_id","submission_id","entry_id"]):
            target_tbl, target_cols = t, cols
            break
    if not target_tbl:
        return None

    period_col = _pick_first(target_cols, ["period","month","period_label"])
    target_id  = _pick_first(target_cols, ["id","response_id","issue_id","record_id","submission_id","entry_id"])
    if not period_col or not target_id:
        return None

    row = cur.execute(
        f"""
        SELECT t.{period_col}
        FROM {attach_tbl} a
        JOIN {target_tbl} t ON t.{target_id} = a.{fk_col}
        WHERE a.{fname_col} = ?
           OR a.{fname_col} LIKE ?
        ORDER BY t.{period_col} DESC
        LIMIT 1
        """,
        (file_basename, f"%/{file_basename}")
    ).fetchone()
    if row and row[0]:
        return _norm_period_label(str(row[0]))
    return None

def resolve_attachment_period(db_path: Optional[Path], file_path: Path) -> str:
    """
    Resolve a Mon-YY label (e.g., 'Jul-25') for this attachment:
      1) Try DB lookup (direct or via join).
      2) Else fallback to the *current* month.
    """
    if db_path and db_path.exists():
        try:
            with sqlite3.connect(str(db_path)) as con:
                cur = con.cursor()
                period = _find_period_from_attachments(cur, file_path.name) or _find_period_via_join(cur, file_path.name)
                if period:
                    return period
        except Exception:
            pass
    return mon_yy()

# -------------------------------------------------------------------
# SharePoint upload helpers (and folder creation)
# -------------------------------------------------------------------
def _ensure_folder(remote_folder: str) -> None:
    """
    Create nested folders under the Documents drive if they don't exist.
    Uses Graph 'create folder' by POSTing to /children.
    remote_folder must be RELATIVE to the drive root.
    """
    remote_folder = _norm_sp_segment(remote_folder)
    if not remote_folder:
        return

    token = get_access_token()
    site_id = get_site_id(token)
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    parts = [p for p in remote_folder.split("/") if p]
    acc = []  # accumulated path
    import requests
    for part in parts:
        acc.append(part)
        parent = "/".join(acc[:-1])

        if parent:
            parent_url = f"https://graph.microsoft.com/v1.0/sites/{site_id}/drive/root:/{parent}:/children"
        else:
            parent_url = f"https://graph.microsoft.com/v1.0/sites/{site_id}/drive/root/children"

        resp = requests.get(parent_url, headers=headers, timeout=60)
        resp.raise_for_status()
        names = {item.get("name") for item in resp.json().get("value", [])}
        if part in names:
            continue

        # Create folder under parent
        payload = {"name": part, "folder": {}, "@microsoft.graph.conflictBehavior": "keep"}
        resp2 = requests.post(parent_url, headers=headers, json=payload, timeout=60)
        resp2.raise_for_status()

def upload_to_sp(local: Path, remote_path: str) -> None:
    """
    Upload local file to SharePoint at the given remote path, ensuring folders exist.
    remote_path must be RELATIVE to the drive root (no leading "Shared Documents/").
    """
    remote_path = _norm_sp_segment(remote_path)
    folder = "/".join(remote_path.split("/")[:-1])
    if folder:
        try:
            _ensure_folder(folder)
        except Exception:
            # If ensure fails, rely on Graph PUT auto-behavior (parents might still be required).
            pass
    bio = BytesIO(local.read_bytes())
    upload_file_from_bytesio(remote_path, bio)  # Graph upload (relative to drive root)
