from __future__ import annotations

from typing import List, Dict, Any, Optional, Tuple
from datetime import datetime, timezone
import io
import re
import sqlite3
import hashlib
import os
import json, glob, os
from app.utils.config import settings
from pathlib import Path
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Query
from fastapi.responses import StreamingResponse, FileResponse
from pydantic import BaseModel
import sqlite3
from ..services.auth_service import get_current_user
from ..services.data_service import load_merged_data
from ..services.entity_master import ENTITY_MASTER

router = APIRouter(prefix="/respond", tags=["respond"])
from app.services.data_service import load_merged_data, export_raw_rows

from fastapi.responses import StreamingResponse
from datetime import datetime

from app.utils.config import settings

router = APIRouter(prefix="/respond", tags=["respond"])


CACHE_DIR = settings.cache_path
DATA_DIR  = settings.data_path()

# If you already have CACHE_DIR / DATA_DIR defined, keep them; just ensure they are set as above.

_PERIOD_RGX = re.compile(r"^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}$", re.I)

CACHE_ROOT = Path(settings.data_cache_dir).resolve()
INPUT_ROOT = Path(settings.data_cache_dir).expanduser().resolve()
RESPONSES_DB = DATA_DIR / "responses.db"

ATTACH_DIR = DATA_DIR / "attachments"
ATTACH_DIR.mkdir(parents=True, exist_ok=True)

_SAFE_CHARS = re.compile(r"[^A-Za-z0-9._-]+")

def _safe_name(name: str) -> str:
    base = Path(name or "file.bin").name  # strips any path parts
    return _SAFE_CHARS.sub("_", base)

# ---------------- utils ----------------

def _connect():
    con = sqlite3.connect(RESPONSES_DB, timeout=5)
    # Set WAL once per connection; harmless if already set
    try:
        con.execute("PRAGMA journal_mode=WAL;")
        con.execute("PRAGMA synchronous=NORMAL;")
        con.execute("PRAGMA busy_timeout=5000;")
    except Exception:
        pass
    return con

# === BEGIN: SharePoint cache helpers ===

_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
_MONTH_INDEX = {m:i for i,m in enumerate(_MONTHS)}

def _cache_base_dir() -> Path:
    """
    The only place we consider for input files: the SharePoint-synced cache.
    Set via DATA_CACHE_DIR in .env / Azure App Settings.
    """
    # Fallback just in case, but you should set DATA_CACHE_DIR
    return Path(settings.data_cache_dir or "").expanduser().resolve()

def _cache_periods() -> list[str]:
    """
    Read period folders from the cache dir (e.g., Aug-25, Jul-25), newest last.
    """
    base = _cache_base_dir()
    if not base.exists():
        return []
    names = []
    for p in base.iterdir():
        if p.is_dir() and _PERIOD_RGX.match(p.name):
            names.append(p.name.title())
    # sort by (year, month_index)
    def _key(s: str):
        m, yy = s.split("-")
        return (int(yy), _MONTH_INDEX[m[:3].title()])
    return sorted(names, key=_key)

def _resolve_requested_period(requested: str | None, periods: list[str]) -> str | None:
    """
    Implements 'Current' resolution against cache-based periods.
    """
    if not periods:
        return None
    if not requested:
        return periods[-1]               # latest (newest) period
    req = str(requested).strip()
    if req.lower().startswith("current"):
        return periods[-1]               # latest (newest) period
    # validate format; if invalid, fall back to latest
    return req.title() if _PERIOD_RGX.match(req) else periods[-1]
# === END: SharePoint cache helpers ===


def _allowed_entities(current_user: dict) -> set[str]:
    from . import admin as admin_router
    eg_map = {g["name"]: set(g.get("entities", [])) for g in admin_router.load_entity_groups()}
    ent = set((current_user.get("entities") or []))
    for g in (current_user.get("entity_groups") or []):
        ent |= eg_map.get(g, set())
    return ent


def _has_role(user: Dict[str, Any], roles: set[str]) -> bool:
    return (user.get("role") or "").strip() in roles

def _norm_entity(v: object) -> str:
    """
    Normalize entity keys so 'E_609', 'E-609', '609', ' e 609 ' all map to '609'.
    Strips spaces/underscores/hyphens; uppercases; drops a leading 'E' if the rest is digits.
    """
    s = str(v or "").strip().upper().replace(" ", "").replace("_", "").replace("-", "")
    if s.startswith("E") and s[1:].isdigit():
        s = s[1:]
    return s

def _entity_mask_for_allowed(series: pd.Series, allowed: set[str]) -> pd.Series:
    """
    Build a boolean mask for a pandas Series of 'Entity' values against an allowed set like {'609','620'}.
    1) Try normalized direct match.
    2) Fallback: match by digit-only token inside the value (helps when Entity holds a full name like '609 - Name').
    """
    if series is None or series.empty or not allowed:
        return pd.Series([False] * (0 if series is None else len(series)), index=(series.index if series is not None else None))
    # Path 1: normalized direct match
    s_norm = series.astype(str).map(_norm_entity)
    mask = s_norm.isin(allowed)
    if mask.any():
        return mask
    # Path 2: digits-only token
    s_digits = series.astype(str).str.replace(r"\D+", "", regex=True)
    # Keep only purely digit allowed items for this comparison
    allowed_digits = {x for x in allowed if x.isdigit()}
    if allowed_digits:
        mask2 = s_digits.isin(allowed_digits)
        return mask2
    return mask


def _clean(values: Optional[List[str]]) -> Optional[List[str]]:
    if not values:
        return None
    out = []
    for v in values:
        if v is None:
            continue
        s = str(v).strip()
        if not s or s.lower() == "all":
            continue
        out.append(s)
    return out or None

import re

# --- Entity Summary ---------------------------------------------------------

from fastapi import Query
from typing import Optional, Dict, Any, List
import sqlite3
import pandas as pd
import re

@router.get("/dashboard/entity-summary")
@router.get("/entity_summary")
def entity_summary(
    entity: Optional[List[str]] = Query(None),
    period: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    df_all, meta = load_merged_data(None, None, None, None, None)
    if df_all is None or df_all.empty:
        return []

    # Resolve period (same logic as respond tab)
    periods = meta.get("periods") or []
    if not period or str(period).strip() == "" or str(period).lower().startswith("current"):
        resolved = periods[-1] if periods else None
    else:
        m = re.search(r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}", str(period), flags=re.I)
        resolved = m.group(0).title() if m else period
    if not resolved:
        return []

    df = df_all[df_all["Period"] == resolved].copy()
    if df.empty:
        return []

    # ---- normalize status ----
    if "Status" not in df.columns:
        df["Status"] = "Open"
    df["Status"] = (
        df["Status"]
        .astype(str)
        .str.title()
        .replace({"Send Back": "Sent Back"})  # ensure we only use "Sent Back"
    )

    # ---- ensure _rowid for joining with responses ----
    def _val(r: pd.Series, *names: str) -> str:
        for n in names:
            if n in r and pd.notna(r[n]):
                return str(r[n])
        return ""

    def _hash_key(*parts: str) -> str:
        return hashlib.sha1(("||".join(parts)).encode("utf-8")).hexdigest()

    def _rowid(r: pd.Series) -> str:
        ent = _val(r, "Entity", "Entity Name")
        acc = _val(r, "Account Code") or _val(r, "Account")
        chk = _val(r, "Check Type")
        det = _val(r, "Issue Detail")
        return _hash_key(ent.strip(), acc.strip(), chk.strip(), det.strip())

    if "_rowid" not in df.columns:
        df["_rowid"] = df.apply(_rowid, axis=1)
    else:
        mask = df["_rowid"].isna() | (df["_rowid"].astype(str).str.strip() == "")
        df.loc[mask, "_rowid"] = df[mask].apply(_rowid, axis=1)

    # ---- overlay this-period statuses from responses.db ----
    try:
        _ensure_db()
        overlay = {}
        with _connect() as con:
            cur = con.execute(
                "SELECT rowid_key, status FROM responses WHERE period=? ORDER BY id DESC",
                (resolved,),
            )
            for rk, st in cur.fetchall():
                if rk and rk not in overlay:
                    overlay[rk] = (st or "").strip().title()
        if overlay:
            df["Status"] = df.apply(
                lambda r: overlay.get(str(r["_rowid"]), r["Status"]),
                axis=1,
            )
    except Exception:
        pass

    # ---- gather 'rollforward in prior periods' keys ----
    prev_rf_keys = set()
    try:
        _ensure_db()
        with _connect() as con:
            cur = con.execute(
                "SELECT DISTINCT rowid_key FROM responses WHERE status IN ('Rollforward','rollforward','RollForward') AND period <> ?",
                (resolved,),
            )
            prev_rf_keys = {rk for (rk,) in cur.fetchall() if rk}
    except Exception:
        prev_rf_keys = set()

    # ---- optional filter by entity ----
    if entity and "Entity" in df.columns:
        ents = [str(x).strip() for x in entity if str(x).strip()]
        if ents:
            df = df[df["Entity"].astype(str).isin(ents)]

    if df.empty:
        return []

    # ---- per-entity aggregation ----
    def _count(g, status):
        return (g["Status"] == status).sum()

    out = []
    for ent, g in df.groupby("Entity", dropna=True):
        open_c       = _count(g, "Open")
        submitted_c  = _count(g, "Submitted")
        sent_back_c  = _count(g, "Sent Back")
        rollforward_c= _count(g, "Rollforward")
        complete_c   = _count(g, "Complete")
        total_c      = len(g)

        # NEW: rollforward split
        rf_curr = rollforward_c  # current period marked Rollforward
        rf_prev = g["_rowid"].astype(str).isin(prev_rf_keys).sum()  # existed as RF earlier

        out.append({
            "entity": str(ent),
            "open": int(open_c),
            "submitted": int(submitted_c),
            "sent_back": int(sent_back_c),     # <-- 'sent_back' (underscore)
            "rollforward": int(rollforward_c), # keep the overall too (if you want)
            "rf_prev": int(rf_prev),           # Rollforward (Prev)
            "rf_curr": int(rf_curr),           # Rollforward (Curr)
            "complete": int(complete_c),
            "total": int(total_c),
        })

    out.sort(key=lambda r: r["entity"])
    return out


@router.get("/entity_summary/export")
def export_entity_summary(
    entity: Optional[List[str]] = Query(None),
    period: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    rows = entity_summary(entity=entity, period=period, current_user=current_user)
    buf = io.BytesIO()
    if not rows:
        pd.DataFrame([], columns=[
            "Entity","Open","Submitted","Sent Back","Rollforward (Prev)","Rollforward (Curr)","Complete","Total"
        ]).to_excel(buf, index=False)
        buf.seek(0)
        return StreamingResponse(
            buf,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": 'attachment; filename="entity_summary.xlsx"'},
        )

    df = pd.DataFrame(rows)
    # keep the exact order we want
    df = df[[
        "entity","open","submitted","sent_back","rf_prev","rf_curr","complete","total"
    ]].rename(columns={
        "entity": "Entity",
        "open": "Open",
        "submitted": "Submitted",
        "sent_back": "Sent Back",
        "rf_prev": "Rollforward (Prev)",
        "rf_curr": "Rollforward (Curr)",
        "complete": "Complete",
        "total": "Total",
    })

    with pd.ExcelWriter(buf, engine="openpyxl") as xl:
        df.to_excel(xl, index=False, sheet_name="Summary")
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="entity_summary.xlsx"'},
    )

def _resolve_period_label(requested: str | None) -> str | None:
    """
    Normalize 'Current' or a free-form month to a 'Mon-YY' label
    using the same meta periods you use in /issues.
    """
    # Get list of known periods
    _, meta = load_merged_data(None, None, None, None, None)
    periods = meta.get("periods") or []

    if not requested or str(requested).strip() == "" or str(requested).lower().startswith("current"):
        return periods[-1] if periods else None

    m = re.search(r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}", str(requested), flags=re.I)
    return (m.group(0).title() if m else requested)

def _list_local_periods() -> list[str]:
    if not CACHE_DIR.exists():
        return []
    periods = [p.name for p in CACHE_DIR.iterdir() if p.is_dir() and _PERIOD_RGX.match(p.name)]
    # sort desc by year+month; this is simple and works for 20xx
    def key(s: str) -> tuple[int, int]:
        mon = s[:3].title()
        yy = int(s[-2:])
        months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
        return (yy, months.index(mon))
    periods.sort(key=key, reverse=True)
    return periods

def _resolve_period(requested: str) -> str | None:
    if requested and requested.lower() != "current":
        return requested if (CACHE_DIR / requested).is_dir() else None
    # "Current" = most recent in cache
    periods = _list_local_periods()
    return periods[0] if periods else None


def _owner_from_status(s: str) -> str:
    s = (s or "").strip().lower()
    if s == "submitted":
        return "Zone Controlling Team"
    if s in ("send back", "sent back"):
        return "Entity Controller"
    if s == "rollforward":
        return "Entity Controller"
    if s == "open":
        return "Entity Controller"
    if s == "complete":
        return ""
    # fallback — treat unknown statuses as Entity Controller
    return "Entity Controller"

# imports (top of respond.py)
from openpyxl import Workbook
from openpyxl.utils import get_column_letter
import re

def _safe_str(x):
    if x is None:
        return ""
    try:
        return str(x)
    except Exception:
        try:
            return x.decode("utf-8", "ignore")
        except Exception:
            return ""

def _pin_order(all_cols, pinned):
    seen = set()
    out = []
    for p in pinned:
        if p in all_cols and p not in seen:
            out.append(p); seen.add(p)
    for c in sorted(all_cols):
        if c not in seen:
            out.append(c)
    return out


def _pick_first(row: pd.Series, *names: str, default: str = "") -> str:
    for n in names:
        if n in row.index:
            v = row[n]
            if pd.notna(v) and str(v).strip() != "":
                return str(v)
    return default

def _normalize(df: pd.DataFrame) -> pd.DataFrame:
    if "Entity" not in df.columns and "Entity Name" in df.columns:
        df["Entity"] = df["Entity Name"].astype(str)
    if "Account Code" not in df.columns:
        for c in ("Account", "Account_Code", "account_code"):
            if c in df.columns:
                df["Account Code"] = df[c].astype(str)
                break
        if "Account Code" not in df.columns:
            df["Account Code"] = ""
    if "Check Type" not in df.columns:
        for c in ("Check_Type", "check_type"):
            if c in df.columns:
                df["Check Type"] = df[c].astype(str)
                break
        if "Check Type" not in df.columns:
            df["Check Type"] = ""
    if "Issue Type" not in df.columns:
        for c in ("Issue_Type", "issue_type", "Type"):
            if c in df.columns:
                df["Issue Type"] = df[c].astype(str)
                break
    if "Issue Type" not in df.columns:
        # fuzzy header
        def _norm(s: str) -> str:
            return re.sub(r"[\s_]+","",str(s or "").strip().lower())
        for c in df.columns:
            if _norm(c) == "issuetype":
                df["Issue Type"] = df[c].astype(str)
                break
        if "Issue Type" not in df.columns:
            df["Issue Type"] = ""
    if "Issue Detail" not in df.columns:
        for c in ("Issue_Detail","issue_detail"):
            if c in df.columns:
                df["Issue Detail"] = df[c].astype(str); break
        if "Issue Detail" not in df.columns:
            df["Issue Detail"] = ""
    if "Correction / Explanation" not in df.columns:
        for c in ("Correction","Explanation","corr_exp"):
            if c in df.columns:
                df["Correction / Explanation"] = df[c].astype(str); break
        if "Correction / Explanation" not in df.columns:
            df["Correction / Explanation"] = ""
    if "Status" not in df.columns: df["Status"] = ""
    if "With Whom" not in df.columns: df["With Whom"] = ""
    return df

def _derive_issue_type(check_type: str) -> str:
    s = (check_type or "").strip()
    if not s: return ""
    tail = s.split(" - ",1)[1] if " - " in s else s
    tail = re.sub(r"\s*\d+$","",tail).strip()
    return tail

def _hash_key(entity: str, account: str, check_type: str, issue_detail: str) -> str:
    s = f"{entity}│{account}│{check_type}│{issue_detail}"
    return hashlib.sha1(s.encode("utf-8")).hexdigest()

# Keep only original Excel columns (no internal/meta)
_BLACKLIST_EXCEL = {
    "PeriodTS", "_ts", "_resp_by", "_resp_text", "_resp_status",
    "_resp_when", "_resp_attach", "_rowid"
}

# ---- period helpers --------------------------------------------------------

_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
def _prev_period(mon_yy: str) -> Optional[str]:
    """ 'Jul-25' -> 'Jun-25' """
    if not mon_yy or "-" not in mon_yy: return None
    m, y = mon_yy.split("-", 1)
    m = m.title()
    if m not in _MONTHS: return None
    yi = int(y)
    mi = _MONTHS.index(m)
    if mi == 0:
        return f"Dec-{(yi-1)%100:02d}"
    return f"{_MONTHS[mi-1]}-{yi:02d}"

def _period_to_yyyymm(mon_yy: str) -> Optional[str]:
    """ 'Jul-25' -> '2025-07' (assume 20xx) """
    if not mon_yy or "-" not in mon_yy: return None
    m, y = mon_yy.split("-",1)
    m = m.title()
    if m not in _MONTHS: return None
    mm = f"{_MONTHS.index(m)+1:02d}"
    yy = int(y)
    return f"20{yy:02d}-{mm}"


# --- helper: get the latest status per key from history/actions store ---
def _latest_status_map(period: str) -> Dict[str, Tuple[str, str]]:
    """
    Returns { key: (status, with_whom) } using the MOST RECENT action for each key.
    It is tolerant to different storage file names/fields.

    Looks under:
      backend/data/responses/<period>.ndjson|jsonl|json
      backend/data/history/<period>.ndjson|jsonl|json
      backend/data/state/<period>.ndjson|jsonl|json
    Each record is expected to carry enough fields to identify the row (entity/account/check_type/issue_detail)
      and an action/status like: "Submitted", "Sent Back", "Complete", "Rollforward".
    """
    CACHE_ROOT = CACHE_DIR
    persistent = DATA_DIR
    INPUT_ROOT = CACHE_ROOT
    root = persistent
    candidates_dirs = ["responses", "history", "state"]
    candidates_exts = ["ndjson", "jsonl", "json"]


    files: List[Path] = []
    for d in candidates_dirs:
        for ext in candidates_exts:
            files.extend(list((root / d).glob(f"{period}.{ext}")))
    # Also accept any file that starts with the period (e.g., period-*.ndjson)
    for d in candidates_dirs:
        for ext in candidates_exts:
            files.extend(list((root / d).glob(f"{period}-*.{ext}")))
            files.extend(list((root / d).glob(f"{period}_*.{ext}")))

    # Deduplicate & keep newest first
    files = sorted(set(files), key=lambda p: p.stat().st_mtime if p.exists() else 0, reverse=True)

    def _key_from_row(row: Dict[str, Any]) -> Optional[str]:
        # Be liberal with field names
        ent = (row.get("entity") or row.get("Entity") or row.get("entity_name") or "").strip()
        acc = (row.get("account") or row.get("Account") or row.get("account_code") or row.get("Account Code") or "").strip()
        chk = (row.get("check_type") or row.get("Check Type") or "").strip()
        det = (row.get("issue_detail") or row.get("Issue Detail") or "").strip()
        if not ent or not acc or not chk or not det:
            return None
        return f"{ent}│{acc}│{chk}│{det}"

    def _normalize_status(s: str) -> str:
        s = (s or "").strip().lower()
        if s in ("submitted", "submit"): return "Submitted"
        if s in ("send back", "sent back", "sentback"): return "Sent Back"
        if s in ("complete", "completed", "closed"): return "Complete"
        if s in ("rollforward",): return "Rollforward"
        return "Open"

    def _owner_from_status(s: str) -> str:
        s = (s or "").strip().lower()
        if s == "submitted": return "Zone Controlling Team"
        if s in ("send back", "sent back"): return "Entity Controller"
        if s in ("rollforward", "open"): return "Entity Controller"
        if s == "complete": return ""
        return "Entity Controller"

    latest: Dict[str, Tuple[str, str, float]] = {}  # key -> (status, with_whom, ts)

    for f in files:
        try:
            if f.suffix.lower() == ".json":
                data = json.loads(f.read_text(encoding="utf-8"))
                rows = data if isinstance(data, list) else data.get("rows") or data.get("items") or []
            else:
                # jsonl/ndjson
                rows = []
                with f.open("r", encoding="utf-8") as fh:
                    for line in fh:
                        line = line.strip()
                        if not line: continue
                        try:
                            rows.append(json.loads(line))
                        except Exception:
                            continue
        except Exception:
            continue

        for r in rows:
            k = _key_from_row(r)
            if not k: 
                continue
            # Accept a bunch of possible fields
            status_raw = r.get("status") or r.get("action") or r.get("event") or r.get("label") or ""
            status_norm = _normalize_status(status_raw)
            ts = 0.0
            for tfield in ("ts", "timestamp", "time", "created_at", "updated_at"):
                v = r.get(tfield)
                if isinstance(v, (int, float)): 
                    ts = float(v); break
                if isinstance(v, str) and v:
                    # any non-empty string; we’ll just rely on file order otherwise
                    ts = ts or 0.0
            who = _owner_from_status(status_norm)
            # keep the latest seen (files already sorted newest first)
            if k not in latest:
                latest[k] = (status_norm, who, ts)

    # Return without ts
    return {k: (v[0], v[1]) for k, v in latest.items()}

# ---- rollforward from responses DB (strict rule) ---------------------------

def _ensure_db():
    """Create responses table if missing. Add new columns if the DB is from an older build."""
    os.makedirs(os.path.dirname(RESPONSES_DB), exist_ok=True)
    with _connect() as con:
        con.execute("""
        CREATE TABLE IF NOT EXISTS responses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            period TEXT,
            rowid_key TEXT,
            entity TEXT,
            account_code TEXT,
            check_type TEXT,
            issue_detail TEXT,
            status TEXT,
            responder TEXT,
            response TEXT,
            attachment TEXT,
            last_updated TEXT
        )
        """)
        # If DB was created by an older version, add `period` if it isn't there yet.
        try:
            con.execute("ALTER TABLE responses ADD COLUMN period TEXT")
        except Exception:
            # Will raise 'duplicate column name' once; that's fine.
            pass

def _resolve_period_label(requested: Optional[str]) -> str:
    """Turn 'Current' (or blank) into the latest period label like 'Jul-25'."""
    _df, _meta = load_merged_data(None, None, None, None, None)
    periods = _meta.get("periods") or []
    if not requested or str(requested).strip() == "" or str(requested).lower().startswith("current"):
        return periods[-1] if periods else ""
    m = re.search(r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}", str(requested), flags=re.I)
    return m.group(0).title() if m else str(requested)


def _rf_map_from_previous_period(prev_period: Optional[str]) -> Dict[str, str]:
    """
    Return { composite_key: 'Rollforward' } ONLY when the **latest** entry for that key
    in the **previous period** has status 'Rollforward'.
    """
    if not prev_period:
        return {}

    yyyymm = _period_to_yyyymm(prev_period)
    if not yyyymm:
        return {}

    _ensure_db()
    with _connect() as con:
        rows = con.execute("""
            SELECT entity, account_code, check_type, issue_detail, status, last_updated
            FROM responses
            WHERE substr(last_updated,1,7) = ?
        """, (yyyymm,)).fetchall()

    if not rows:
        return {}

    # group by composite key -> pick latest by last_updated
    from collections import defaultdict
    grp: Dict[str, List[Tuple[str,str,str,str,str,str]]] = defaultdict(list)
    for entity, account_code, check_type, issue_detail, status, last_updated in rows:
        key = f"{(entity or '').strip()}│{(account_code or '').strip()}│{(check_type or '').strip()}│{(issue_detail or '').strip()}"
        grp[key].append((entity, account_code, check_type, issue_detail, status, last_updated))

    rf: Dict[str, str] = {}
    for k, items in grp.items():
        items.sort(key=lambda t: t[5] or "", reverse=True)  # by last_updated desc
        latest_status = (items[0][4] or "").strip().title()
        if latest_status == "Rollforward":
            rf[k] = "Rollforward"
    return rf

# ---------------- models ----------------

class HistoryRow(BaseModel):
    responder: str
    status: str
    response: str
    last_updated: str
    attachment: Optional[str] = None

class FileStamp(BaseModel):
    period: str
    ts: Optional[str] = None
    timestamp: Optional[str] = None

class RespondMeta(BaseModel):
    entities: List[str]
    checkTypes: List[str]
    statuses: List[str]
    withWhom: List[str]
    periods: List[str]
    lastSync: Optional[str] = None
    lastFileLabel: Optional[str] = None
    files: Optional[List[FileStamp]] = None

# ---------------- endpoints ----------------

@router.get("/meta", response_model=RespondMeta)
def get_meta(current_user: Dict[str, Any] = Depends(get_current_user)):
    # 1) Load the merged dataset (this reads whatever data_service is set to use),
    # but we will *not* take periods from it; we will take periods from the cache.
    df, meta = load_merged_data(None, None, None, None, None)
    if df is None:
        df = pd.DataFrame()

    # 2) Scope by entity for non-admin / non-zone-controller; expand groups
    role_lc = (current_user.get("role") or "").strip().lower()
    allowed = set()
    if role_lc not in {"admin", "zone controller"}:
        allowed = _allowed_entities(current_user)

    if allowed and "Entity" in df.columns:
        allowed_norm = {_norm_entity(a) for a in allowed}
        mask = _entity_mask_for_allowed(df["Entity"], allowed_norm)
        df = df[mask]

    # 3) Entities (prefer master list, filtered by allowed)
    if not ENTITY_MASTER.empty and "FullName" in ENTITY_MASTER.columns:
        ents = ENTITY_MASTER["FullName"].dropna().astype(str)
        if allowed:
            allowed_norm = {_norm_entity(a) for a in allowed}
            ents_digits = ents.str.replace(r"\D+", "", regex=True)
            ents = ents[ents_digits.apply(lambda d: d in allowed_norm)]
        entities = sorted(ents.unique().tolist()) or sorted(
            df.get("Entity", pd.Series(dtype=str)).dropna().astype(str).unique().tolist()
        )
    else:
        entities = sorted(
            df.get("Entity", pd.Series(dtype=str)).dropna().astype(str).unique().tolist()
        )

    # 4) Other option lists, derived from data with sane fallbacks
    def uniq(col, fallback=None):
        colvals = df.get(col, pd.Series(dtype=str)).dropna().astype(str).unique().tolist()
        colvals = [x for x in colvals if x and x.lower() != "nan"]
        if not colvals and fallback:
            return fallback
        return sorted(colvals)

    check_types = uniq("Check Type")
    statuses    = [s.title().replace("Send Back", "Sent Back")
                   for s in uniq("Status", ["Open","Submitted","Sent Back","Rollforward","Complete"])]
    with_whom   = uniq("With Whom", ["Entity Controller","Zone Controlling Team"])

    # 5) **CRITICAL**: build periods *only* from the SharePoint cache dir (DATA_CACHE_DIR)
    periods = _cache_periods()  # newest last
    # meta/files & last_sync are still shown if present, but periods themselves come from cache
    files = (meta or {}).get("files") or []
    last_sync = (meta or {}).get("last_sync")

    # Fancy “last refresh” label based on latest period + its timestamp if available
    last_file_label = None
    try:
        latest = periods[-1] if periods else None
        ts = next(
            (f.get("ts") or f.get("timestamp")
             for f in files if isinstance(f, dict) and f.get("period") == latest),
            None,
        )
        if latest:
            last_file_label = f"{latest} • {ts}" if ts else latest
    except Exception:
        pass

    return RespondMeta(
        entities=entities,
        checkTypes=check_types,
        statuses=statuses,
        withWhom=with_whom,
        periods=periods,
        lastSync=last_sync,
        lastFileLabel=last_file_label,
        files=files,
    )

@router.get("/issues")
def get_respond_issues(
    entity: Optional[List[str]] = Query(None),
    check_type: Optional[List[str]] = Query(None),
    status: Optional[List[str]] = Query(None),
    with_whom: Optional[List[str]] = Query(None),
    period: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Load issues for the given period, overlaying only responses that belong to that same period,
    and attach the FULL raw Excel row to `_excel` for the modal.
    Period resolution pulls strictly from the SharePoint-synced cache (DATA_CACHE_DIR).
    """
    # Load full merged data once
    df_all, meta = load_merged_data(None, None, None, None, None)
    if df_all is None or df_all.empty:
        return []

    # -- CRITICAL: Resolve 'period' from the cache (DATA_CACHE_DIR), not from whatever df happens to contain.
    cache_periods = _cache_periods()  # newest last
    if not cache_periods:
        return []

    req = (period or "").strip()
    if req == "" or req.lower().startswith("current"):
        resolved = cache_periods[-1]
    else:
        m = re.search(r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}", req, flags=re.I)
        candidate = (m.group(0).title() if m else req.title())
        resolved = candidate if candidate in cache_periods else cache_periods[-1]

    # Period filter
    df = df_all[df_all.get("Period", "").astype(str) == resolved].copy()
    if df.empty:
        return []

    # Stable rowid
    def _val(r: pd.Series, *names: str) -> str:
        for n in names:
            if n in r and pd.notna(r[n]):
                return str(r[n])
        return ""

    def _rowid(r: pd.Series) -> str:
        ent = _val(r, "Entity", "Entity Name")
        acc = _val(r, "Account Code") or _val(r, "Account")
        chk = _val(r, "Check Type")
        det = _val(r, "Issue Detail")
        return _hash_key(ent.strip(), acc.strip(), chk.strip(), det.strip())

    if "_rowid" not in df.columns:
        df["_rowid"] = df.apply(_rowid, axis=1)
    else:
        mask = df["_rowid"].isna() | (df["_rowid"].astype(str).str.strip() == "")
        df.loc[mask, "_rowid"] = df[mask].apply(_rowid, axis=1)

    # Scope by entities for non-admin / non-ZC
    role = (current_user.get("role") or "").strip().lower()
    if role not in {"admin", "zone controller"}:
        allowed = _allowed_entities(current_user)
        if allowed:
            allowed_norm = {_norm_entity(a) for a in allowed}
            if "Entity" in df.columns:
                mask = _entity_mask_for_allowed(df["Entity"], allowed_norm)
                df = df[mask]
            else:
                df = df.iloc[0:0]
        else:
            df = df.iloc[0:0]

    if df.empty:
        return []

    # Normalize status/with_whom
    def _owner_for_status(s: str) -> str:
        s = (s or "").lower()
        if s == "submitted": return "Zone Controlling Team"
        if s in ("sent back","send back"): return "Entity Controller"
        if s in ("rollforward","open"): return "Entity Controller"
        if s == "complete": return ""
        return "Entity Controller"

    if "Status" not in df.columns:
        df["Status"] = "Open"
    df["Status"] = df["Status"].astype(str).str.title().replace({"Send Back": "Sent Back"})
    df["With Whom"] = df["Status"].apply(_owner_for_status)

    # Overlay responses for THIS period
    overlay = {}
    try:
        _ensure_db()
        with _connect() as con:
            cur = con.execute(
                "SELECT rowid_key, status FROM responses WHERE period=? ORDER BY id DESC",
                (resolved,)
            )
            for rk, st in cur.fetchall():
                if not rk or rk in overlay:
                    continue
                st = (st or "").strip().title().replace("Send Back", "Sent Back")
                overlay[rk] = (st, _owner_for_status(st))
    except Exception:
        pass

    if overlay:
        df["Status"] = df.apply(
            lambda r: overlay.get(str(r["_rowid"]), (r["Status"], r.get("With Whom","")))[0],
            axis=1
        )
        df["With Whom"] = df["Status"].apply(_owner_for_status)

    # Filters
    def _clean(lst):
        if not lst: return None
        out = [str(x).strip() for x in lst if str(x).strip() and str(x).lower() != "all"]
        return out or None

    ents = _clean(entity)
    cts  = _clean(check_type)
    sts  = _clean(status)
    wws  = _clean(with_whom)

    if ents and "Entity" in df.columns:
        df = df[df["Entity"].astype(str).isin(ents)]
    if cts and "Check Type" in df.columns:
        df = df[df["Check Type"].astype(str).isin(cts)]
    if sts:
        df = df[df["Status"].astype(str).str.title().isin([s.title() for s in sts])]
    if wws and "With Whom" in df.columns:
        df = df[df["With Whom"].astype(str).isin(wws)]

    if df.empty:
        return []

    df = df.fillna("")

    # Attach FULL raw Excel row for the modal (for *this* resolved period)
    raw_rows = export_raw_rows(None, None, None, None, resolved)

    def _norm_key(x: Any) -> str:
        return re.sub(r"\s+", " ", str(x or "")).strip().lower()

    if raw_rows is None or raw_rows.empty:
        raw_norm = pd.DataFrame()
    else:
        raw_rows = raw_rows.copy()
        if "Account Code" not in raw_rows.columns and "Account" in raw_rows.columns:
            raw_rows["Account Code"] = raw_rows["Account"]
        raw_norm = pd.DataFrame({
            "_n_entity":  raw_rows.get("Entity", pd.Series(dtype=str)).astype(str).map(_norm_key),
            "_n_account": raw_rows.get("Account Code", pd.Series(dtype=str)).astype(str).map(_norm_key),
            "_n_check":   raw_rows.get("Check Type", pd.Series(dtype=str)).astype(str).map(_norm_key),
            "_n_detail":  raw_rows.get("Issue Detail", pd.Series(dtype=str)).astype(str).map(_norm_key),
        })
        raw_norm["_row_index"] = raw_rows.index

    out = []
    for _, r in df.iterrows():
        ent = r.get("Entity","")
        acc = r.get("Account Code","")
        chk = r.get("Check Type","")
        det = r.get("Issue Detail","")

        excel_full = r.to_dict()
        try:
            n_ent = _norm_key(ent)
            n_acc = _norm_key(acc or r.get("Account",""))
            n_chk = _norm_key(chk)
            n_det = _norm_key(det)
            if not raw_norm.empty:
                match_idx = raw_norm.index[
                    (raw_norm["_n_entity"] == n_ent) &
                    (raw_norm["_n_account"] == n_acc) &
                    (raw_norm["_n_check"] == n_chk) &
                    (raw_norm["_n_detail"] == n_det)
                ]
                if len(match_idx) > 0:
                    src_row = raw_rows.loc[int(raw_norm.loc[match_idx[0], "_row_index"])]
                    excel_full = {k: ("" if pd.isna(v) else v) for k, v in src_row.to_dict().items()}
        except Exception:
            pass

        out.append({
            "entity": ent,
            "account_code": acc,
            "check_type": chk,
            "issue_type": r.get("Issue Type",""),
            "issue_detail": det,
            "corr_exp": r.get("Correction / Explanation",""),
            "status": r.get("Status",""),
            "with_whom": r.get("With Whom",""),
            "_rowid": str(r["_rowid"]),
            "_excel": excel_full,
            "_raw": r.to_dict(),
        })

    return out

@router.get("/export")
def export_respond_as_excel(
    entity: Optional[List[str]] = Query(None),
    check_type: Optional[List[str]] = Query(None),
    status: Optional[List[str]] = Query(None),
    with_whom: Optional[List[str]] = Query(None),
    period: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    # 1) Get the exact rows you see in the UI
    items = get_respond_issues(entity, check_type, status, with_whom, period, current_user)

    buf = io.BytesIO()
    if not items:
        pd.DataFrame([], columns=["Entity","Account Code","Check Type","Issue Type","Issue Detail","Status (App)","Response History"]) \
          .to_excel(buf, index=False)
        buf.seek(0)
        return StreamingResponse(
            buf,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": 'attachment; filename="respond_export.xlsx"'}
        )

    # 2) Build the union/order of source Excel columns from the attached _excel
    ordered_cols: List[str] = []
    seen = set()
    for it in items:
        x = (it.get("_excel") or {})
        for c in x.keys():
            if not str(c).startswith("_") and c not in seen:
                seen.add(c); ordered_cols.append(c)

    # 3) Build a map of rowid_key -> list of response lines
    rowids = [str(r.get("_rowid")) for r in items if r.get("_rowid")]
    history_map: Dict[str, List[str]] = {}
    if rowids:
        try:
            with _connect() as con:
                placeholders = ",".join(["?"] * len(rowids))
                cur = con.execute(
                    f"""SELECT rowid_key, period, responder, status, response, last_updated
                        FROM responses
                        WHERE rowid_key IN ({placeholders})
                        ORDER BY id ASC""",
                    rowids,
                )
                from collections import defaultdict
                tmp = defaultdict(list)
                for rk, per, resp_by, st, resp_txt, ts in cur.fetchall():
                    per = per or ""
                    resp_by = resp_by or ""
                    st = (st or "").title()
                    ts = ts or ""
                    resp_txt = resp_txt or ""
                    line = f"[{per}] {resp_by} • {st} • {ts} — {resp_txt}".strip()
                    tmp[str(rk)].append(line)
                history_map = dict(tmp)
        except Exception as e:
            print("build history failed:", e)

    # 4) Compose output rows: original Excel cols + Status (App) + Response History
    out_rows: List[Dict[str, Any]] = []
    for it in items:
        rk = str(it.get("_rowid") or "")
        excel = dict((it.get("_excel") or {}))  # shallow copy
        # make sure all ordered columns exist
        for c in ordered_cols:
            excel.setdefault(c, "")
        excel["Status (App)"] = it.get("status") or ""
        excel["Response History"] = "\n".join(history_map.get(rk, []))
        out_rows.append(excel)

    df = pd.DataFrame(out_rows, columns=ordered_cols + ["Status (App)", "Response History"])
    with pd.ExcelWriter(buf, engine="openpyxl") as xl:
        df.to_excel(xl, index=False, sheet_name="Issues")
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="respond_export.xlsx"'}
    )



# -------- history (rowid-first, text fallback) --------

@router.get("/history", response_model=List[HistoryRow])
def get_history(
    entity: str = Query(None),
    account_code: str = Query(None),
    check_type: str = Query(None),
    issue_detail: str = Query(None),
    rowid: str = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    def _norm(s: str) -> str:
        return re.sub(r"\s+"," ",(s or "").strip())

    _ensure_db()
    with _connect() as con:
        # 1) rowid match (preferred)
        if rowid:
            cur = con.execute("""
              SELECT responder, response, status, last_updated, attachment
              FROM responses
              WHERE rowid_key=?
              ORDER BY id DESC
            """, (rowid,))
            rows = [HistoryRow(responder=r, response=resp, status=s, last_updated=ts, attachment=att)
                    for (r, resp, s, ts, att) in cur.fetchall()]
            return rows

        # 2) fallback to stable trio + normalized detail
        cur = con.execute("""
          SELECT responder, response, status, last_updated, attachment, issue_detail
          FROM responses
          WHERE entity=? AND account_code=? AND check_type=?
          ORDER BY id DESC
        """, (entity, account_code, check_type))
        fetched = cur.fetchall()

    wanted = _norm(issue_detail or "")
    exact, loose = [], []
    for responder, response, status, ts, att, det in fetched:
        if det == issue_detail:
            exact.append((responder, response, status, ts, att))
        elif _norm(det) == wanted:
            loose.append((responder, response, status, ts, att))
    chosen = exact or loose
    return [HistoryRow(responder=r, response=resp, status=s, last_updated=ts, attachment=att)
            for (r, resp, s, ts, att) in chosen]

@router.post("/history", response_model=List[HistoryRow])
def get_history_post(
    entity: str = Form(None),
    account_code: str = Form(None),
    check_type: str = Form(None),
    issue_detail: str = Form(None),
    rowid: str = Form(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    return get_history(entity, account_code, check_type, issue_detail, rowid, current_user)


@router.post("/submit")
async def submit_response(
    entity: str = Form(...),
    account_code: str = Form(...),
    check_type: str = Form(...),
    issue_detail: str = Form(...),
    response_text: str = Form(""),
    status: str = Form("Submitted"),
    rowid: Optional[str] = Form(None),
    period: Optional[str] = Form(None),
    attachment: UploadFile | None = File(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Strict submit endpoint.
    - Only Entity Controller / GBS Team (Admin bypass).
    - Non-Admin can ONLY set 'Submitted' here.
    - Entity scope enforced using the same normalization as GET routes.
    """
    _ensure_db()

    # ---- Role (who may use /submit) -----------------------------------------
    role_raw = (current_user.get("role") or "").strip()
    role_lc  = role_raw.lower()
    if role_lc != "admin":
        if role_raw not in {"Entity Controller", "GBS Team"}:
            raise HTTPException(status_code=403, detail="Only Entity Controller/GBS Team can submit.")

    # ---- Lock the status to Submitted for non-Admin --------------------------
    req_in = (status or "Submitted").strip().title().replace("Send Back", "Sent Back")
    if role_lc != "admin" and req_in != "Submitted":
        raise HTTPException(status_code=403, detail="You are not authorized to change the status of this item.")
    req = req_in if role_lc == "admin" else "Submitted"

    # ---- Entity scope (Admin bypass) ----------------------------------------
    if role_lc != "admin":
        allowed = _allowed_entities(current_user)  # expands entity_groups
        allowed_norm   = {_norm_entity(a) for a in allowed}
        allowed_digits = {a for a in allowed_norm if a.isdigit()}
        target_norm    = _norm_entity(entity)
        target_digits  = re.sub(r"\D+", "", str(entity or ""))

        if not (target_norm in allowed_norm or (target_digits and target_digits in allowed_digits)):
            raise HTTPException(status_code=403, detail="Not allowed for this entity")

    # ---- Optional attachment -------------------------------------------------
    saved: Optional[str] = None
    if attachment is not None:
        content = await attachment.read()
        if content:
            safe = _safe_name(attachment.filename)
            name = f"{datetime.utcnow().strftime('%Y%m%d%H%M%S')}_{safe}"
            path = ATTACH_DIR / name
            path.write_bytes(content)
            saved = name  # you already store/return this in your response payload

    # ---- Stable row key + period --------------------------------------------
    if not rowid:
        rowid = _hash_key(entity, account_code, check_type, issue_detail)
    resolved_period = _resolve_period_label(period) or _resolve_period_label(None)

    # ---- Persist -------------------------------------------------------------
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H%M%SZ")
    with _connect() as con:
        con.execute("""
            INSERT INTO responses(
                period, rowid_key, entity, account_code, check_type, issue_detail,
                status, responder, response, attachment, last_updated
            )
            VALUES(?,?,?,?,?,?,?,?,?,?,?)
        """, (
            resolved_period, rowid, entity, account_code, check_type, issue_detail,
            req, current_user.get("email",""), response_text, saved, now
        ))
        con.commit()

    return {
        "responder": current_user.get("email",""),
        "status": req,
        "response": response_text,
        "last_updated": now,
        "attachment": saved
    }


# ---- Common saver for ZCT actions -----------------------------------------
def _record_action(status_label: str,
                   entity: str, account: str, account_code: str,
                   check_type: str, issue_detail: str,
                   response_text: str, rowid: Optional[str],
                   responder_email: str,
                   period: Optional[str] = None) -> Dict[str, Any]:
    _ensure_db()
    chosen_account = (account_code or account or "").strip()
    if not rowid:
        rowid = _hash_key((entity or "").strip(), chosen_account,
                          (check_type or "").strip(), (issue_detail or "").strip())

    resolved_period = _resolve_period_label(period) or _resolve_period_label(None)

    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H%M%SZ")
    with _connect() as con:
        con.execute("""
            INSERT INTO responses(
                period, rowid_key, entity, account_code, check_type, issue_detail,
                status, responder, response, attachment, last_updated
            )
            VALUES(?,?,?,?,?,?,?,?,?,?,?)
        """, (
            resolved_period, rowid, entity, chosen_account, check_type, issue_detail,
            status_label, responder_email, response_text, None, now
        ))
        con.commit()
    return {
        "responder": responder_email,
        "status": status_label,
        "response": response_text,
        "last_updated": now,
        "attachment": None
    }


# ---- Zone actions: Sent Back / Rollforward / Complete ----------------------

@router.post("/sendback")
async def send_back_response(
    entity: str = Form(...),
    account_code: str = Form(...),
    check_type: str = Form(...),
    issue_detail: str = Form(...),
    response_text: str = Form(""),
    rowid: Optional[str] = Form(None),
    period: Optional[str] = Form(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    role_lc = (current_user.get("role") or "").strip().lower()

    # Role gate: only DC/RC/ZC (or Admin)
    if role_lc not in {"admin", "zone controller", "divisional controller", "regional controller"}:
        raise HTTPException(status_code=403, detail="Only Divisional/Regional/Zone Controllers can send back.")

    # Entity scope (skip for Admin/ZC)
    if role_lc not in {"admin", "zone controller"}:
        allowed = _allowed_entities(current_user)
        allowed_norm = {_norm_entity(a) for a in allowed}
        allowed_digits = {a for a in allowed_norm if a.isdigit()}
        target_norm = _norm_entity(entity)
        target_digits = re.sub(r"\D+", "", str(entity or ""))
        if not (target_norm in allowed_norm or (target_digits and target_digits in allowed_digits)):
            raise HTTPException(status_code=403, detail="Not allowed for this entity")

    return _record_action(
        "Sent Back",
        entity, account_code, account_code, check_type, issue_detail,
        response_text, rowid, current_user.get("email", ""), period
    )

@router.post("/rollforward")
async def rollforward_response(
    entity: str = Form(...),
    account_code: str = Form(...),
    check_type: str = Form(...),
    issue_detail: str = Form(...),
    response_text: str = Form(""),
    rowid: Optional[str] = Form(None),
    period: Optional[str] = Form(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    role_lc = (current_user.get("role") or "").strip().lower()

    # Role gate: only ZC (or Admin)
    if role_lc not in {"admin", "zone controller"}:
        raise HTTPException(status_code=403, detail="Only Zone Controller can set rollforward.")

    # Entity scope (skip for Admin/ZC)
    if role_lc not in {"admin", "zone controller"}:
        allowed = _allowed_entities(current_user)
        allowed_norm = {_norm_entity(a) for a in allowed}
        allowed_digits = {a for a in allowed_norm if a.isdigit()}
        target_norm = _norm_entity(entity)
        target_digits = re.sub(r"\D+", "", str(entity or ""))
        if not (target_norm in allowed_norm or (target_digits and target_digits in allowed_digits)):
            raise HTTPException(status_code=403, detail="Not allowed for this entity")

    return _record_action(
        "Rollforward",
        entity, account_code, account_code, check_type, issue_detail,
        response_text, rowid, current_user.get("email", ""), period
    )

@router.post("/complete")
async def complete_response(
    entity: str = Form(...),
    account_code: str = Form(...),
    check_type: str = Form(...),
    issue_detail: str = Form(...),
    response_text: str = Form(""),
    rowid: Optional[str] = Form(None),
    period: Optional[str] = Form(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    role_lc = (current_user.get("role") or "").strip().lower()

    # Role gate: only ZC (or Admin)
    if role_lc not in {"admin", "zone controller"}:
        raise HTTPException(status_code=403, detail="Only Zone Controller can complete.")

    # Entity scope (skip for Admin/ZC)
    if role_lc not in {"admin", "zone controller"}:
        allowed = _allowed_entities(current_user)
        allowed_norm = {_norm_entity(a) for a in allowed}
        allowed_digits = {a for a in allowed_norm if a.isdigit()}
        target_norm = _norm_entity(entity)
        target_digits = re.sub(r"\D+", "", str(entity or ""))
        if not (target_norm in allowed_norm or (target_digits and target_digits in allowed_digits)):
            raise HTTPException(status_code=403, detail="Not allowed for this entity")

    return _record_action(
        "Complete",
        entity, account_code, account_code, check_type, issue_detail,
        response_text, rowid, current_user.get("email", ""), period
    )



@router.get("/attachment/{filename}")
def download_attachment(filename: str):
    # reuse your sanitizer
    safe = _safe_name(filename)
    path = (ATTACH_DIR / safe).resolve()
    # ensure the resolved path is still inside ATTACH_DIR
    if not str(path).startswith(str(ATTACH_DIR.resolve())):
        raise HTTPException(status_code=400, detail="Invalid filename")
    if not path.exists():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(path)


@router.get("/debug-source")
def debug_source(
    period: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Diagnostic: show how the backend resolves the source file for the Respond tab.
    Does NOT change any data; only reports what would be used.
    """
    import re
    from pathlib import Path

    # Use same meta as normal code
    _, meta = load_merged_data(None, None, None, None, None)

    def normalize_period(val: Optional[str]) -> Optional[str]:
        if not val:
            return None
        s = str(val).strip()
        m = re.search(r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}", s, flags=re.I)
        if m:
            return m.group(0).title()
        if s.lower().startswith("current"):
            periods = (meta or {}).get("periods") or []
            return periods[-1] if periods else None
        return None

    normalized = normalize_period(period)
    if not normalized:
        periods = (meta or {}).get("periods") or []
        normalized = periods[-1] if periods else None

    cache_base = Path(settings.data_cache_dir) if settings.data_cache_dir else Path(settings.cache_path)
    input_dir = CACHE_ROOT / (normalized or "")
    exists = input_dir.exists()
    files = []
    chosen = None
    rows_read = 0
    sample = []

    if exists:
        token = re.escape(normalized or "")
        all_xlsx = sorted(input_dir.glob("*.xlsx"), key=lambda p: p.stat().st_mtime, reverse=True)
        for p in all_xlsx:
            files.append({
                "name": p.name,
                "mtime": datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds"),
                "contains_period_token": bool(re.search(token, p.name, flags=re.I)) if normalized else False,
            })
        # same selection logic as /issues
        preferred = [p for p in all_xlsx if normalized and re.search(token, p.name, flags=re.I)]
        pick = (preferred[0] if preferred else (all_xlsx[0] if all_xlsx else None))
        if pick:
            chosen = {"name": pick.name, "mtime": datetime.fromtimestamp(pick.stat().st_mtime).isoformat(timespec="seconds")}
            try:
                df = pd.read_excel(pick)
                rows_read = 0 if df is None else int(len(df))
                # sample a few fields to see what month content looks like
                for _, r in (df.head(3) if rows_read else []).iterrows():
                    sample.append({
                        "Entity": str(r.get("Entity", "")),
                        "Account Code": str(r.get("Account Code", r.get("Account", ""))),
                        "Check Type": str(r.get("Check Type", "")),
                        "Issue Detail": str(r.get("Issue Detail", ""))[:120],
                        "Period_col_value": str(r.get("Period", "")),
                    })
            except Exception as e:
                chosen["read_error"] = str(e)

    return {
        "requested_period": period,
        "normalized_period": normalized,
        "folder_path": str(input_dir),
        "folder_exists": exists,
        "files_found": files,        # ordered newest→oldest
        "chosen_file": chosen,       # which one we would read
        "rows_read_from_chosen": rows_read,
        "sample_rows": sample,       # quick peek at content/period column
    }

import tempfile, shutil, re
import pandas as pd
from pandas import ExcelFile
from typing import Optional, List, Dict, Any
from pathlib import Path
from datetime import datetime

EXPECTED_COLS = ["entity", "account code", "check type", "issue detail"]

def _normalize_header(s: Any) -> str:
    return re.sub(r"[\s_]+", " ", str(s or "")).strip().lower()

def _detect_header_row(df_raw: pd.DataFrame) -> Optional[int]:
    """
    df_raw is read with header=None. Detect the row index that most likely contains headers.
    We pick the first row where at least 3 of EXPECTED_COLS appear (after normalization).
    """
    for i in range(min(len(df_raw), 30)):  # scan first 30 rows
        row_vals = [_normalize_header(v) for v in list(df_raw.iloc[i].values)]
        score = sum(1 for c in EXPECTED_COLS if c in row_vals)
        if score >= 3:
            return i
    return None

def _safe_read_all_sheets_detect_header(xlsx_path: Path) -> pd.DataFrame:
    """
    Copy to temp (avoids Windows/OneDrive locks),
    then open with openpyxl, inspect all sheets,
    auto-detect header row, and concatenate clean tables.
    """
    tmpdir = Path(tempfile.gettempdir())
    tmp = tmpdir / f"respond_read_{xlsx_path.name}"
    try:
        shutil.copyfile(xlsx_path, tmp)
        with ExcelFile(tmp, engine="openpyxl") as xf:
            frames: List[pd.DataFrame] = []
            for sheet in xf.sheet_names:
                # read raw with no header to find the header row
                raw = pd.read_excel(xf, sheet_name=sheet, header=None)
                if raw is None or raw.empty:
                    continue
                hdr = _detect_header_row(raw)
                if hdr is None:
                    # fallback: try row 0 but only if it contains at least two expected columns
                    row0 = [_normalize_header(v) for v in list(raw.iloc[0].values)]
                    score0 = sum(1 for c in EXPECTED_COLS if c in row0)
                    if score0 < 2:
                        continue
                    hdr = 0
                # re-read with detected header
                df = pd.read_excel(xf, sheet_name=sheet, header=hdr)
                if df is None or df.empty:
                    continue
                # drop fully-empty rows/cols
                df = df.dropna(how="all").copy()
                if df.empty:
                    continue
                frames.append(df)
            if not frames:
                return pd.DataFrame()
            out = pd.concat(frames, ignore_index=True)
            return out
    finally:
        try:
            if tmp.exists():
                tmp.unlink()
        except Exception:
            pass
@router.get("/debug-xlsx")
def debug_xlsx(
    period: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Lists sheets in the newest file for the selected period and shows
    detected header row + row counts. Helps diagnose 'no data' reads.
    """
    _, meta = load_merged_data(None, None, None, None, None)

    def normalize_period(val: Optional[str]) -> Optional[str]:
        if not val:
            return None
        s = str(val).strip()
        m = re.search(r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}", s, flags=re.I)
        if m:
            return m.group(0).title()
        if s.lower().startswith("current"):
            periods = (meta or {}).get("periods") or []
            return periods[-1] if periods else None
        return None

    resolved = normalize_period(period) or ( (meta or {}).get("periods") or [None] )[-1]
    if not resolved:
        return {"error": "no period"}

    cache_base = Path(settings.data_cache_dir) if settings.data_cache_dir else Path(settings.cache_path)
    month_dir = cache_base / resolved
    if not month_dir.exists():
        return {"error": "folder missing", "folder": str(month_dir)}

    mon, yy = resolved.split("-")
    token_pat = re.compile(rf"\b{re.escape(mon)}[-_ ]?{re.escape(yy)}\b", flags=re.I)
    all_xlsx = sorted(month_dir.glob("*.xlsx"), key=lambda p: p.stat().st_mtime, reverse=True)
    candidates = [p for p in all_xlsx if token_pat.search(p.name)]
    if not candidates:
        return {"error": "no matching files", "folder": str(month_dir), "files": [p.name for p in all_xlsx]}

    latest_file = candidates[0]
    tmpdir = Path(tempfile.gettempdir())
    tmp = tmpdir / f"respond_dbg_{latest_file.name}"
    try:
        shutil.copyfile(latest_file, tmp)
        with ExcelFile(tmp, engine="openpyxl") as xf:
            info = []
            for sheet in xf.sheet_names:
                raw = pd.read_excel(xf, sheet_name=sheet, header=None)
                hdr = _detect_header_row(raw) if raw is not None and not raw.empty else None
                rows = 0
                cols = 0
                headers_preview = []
                if hdr is not None:
                    df = pd.read_excel(xf, sheet_name=sheet, header=hdr)
                    if df is not None:
                        rows = int(len(df.dropna(how="all")))
                        cols = int(len(df.columns))
                        headers_preview = [str(c) for c in list(df.columns)[:10]]
                info.append({
                    "sheet": sheet,
                    "detected_header_row": int(hdr) if hdr is not None else None,
                    "rows_after_parse": rows,
                    "cols": cols,
                    "headers_preview": headers_preview
                })
        return {
            "period": resolved,
            "file": latest_file.name,
            "sheets": info
        }
    finally:
        try:
            if tmp.exists():
                tmp.unlink()
        except Exception:
            pass

# ---------- OVERVIEW DASHBOARD ----------
@router.get("/overview/dashboard")
def overview_dashboard(
    entity: Optional[List[str]] = Query(None),
    period: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """
    Returns all data needed for the Overview tab:
    - headline status counts
    - recurring count (appears in current AND previous period)
    - status mix for pie
    - with_whom mix for pie
    - 3-period bar series
    - 6-period line series
    - top entities (by total in current period)
    - movers (delta vs previous period)
    - issues table rows (same normalized fields you already show elsewhere)
    """
    import re, sqlite3, pandas as pd

    # --- load everything once
    df_all, meta = load_merged_data(None, None, None, None, None)
    if df_all is None or df_all.empty:
        return {
            "period": None,
            "lastFileLabel": (meta or {}).get("last_file_label"),
            "summary": {},
            "recurring": 0,
            "statusMix": [],
            "ownerMix": [],
            "bar3": [],
            "line6": [],
            "topEntities": [],
            "movers": [],
            "issues": [],
        }

    # --- resolve period exactly like respond/issues
    periods = (meta or {}).get("periods") or []
    if not period or str(period).strip() == "" or str(period).lower().startswith("current"):
        resolved = periods[-1] if periods else None
    else:
        m = re.search(r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}", str(period), flags=re.I)
        resolved = m.group(0).title() if m else period
    if not resolved:
        return {
            "period": None,
            "lastFileLabel": None,
            "summary": {},
            "recurring": 0,
            "statusMix": [],
            "ownerMix": [],
            "bar3": [],
            "line6": [],
            "topEntities": [],
            "movers": [],
            "issues": [],
        }

    # --- helper: stable row id (same as you used in respond/issues)
    def _val(r: pd.Series, *names: str) -> str:
        for n in names:
            if n in r and pd.notna(r[n]):
                return str(r[n])
        return ""

    def _rowid(r: pd.Series) -> str:
        ent = _val(r, "Entity", "Entity Name")
        acc = _val(r, "Account Code") or _val(r, "Account")
        chk = _val(r, "Check Type")
        det = _val(r, "Issue Detail")
        return _hash_key(ent.strip(), acc.strip(), chk.strip(), det.strip())

    # --- normalize/owner
    def _owner_for_status(s: str) -> str:
        s = (s or "").lower()
        if s == "submitted": return "Zone Controlling Team"
        if s in ("sent back", "send back"): return "Entity Controller"
        if s in ("rollforward", "open"): return "Entity Controller"
        if s == "complete": return ""
        return "Entity Controller"

    # --- filter by period + (optional) entities
    df = df_all[df_all["Period"] == resolved].copy()
    if df.empty:
        return {
            "period": resolved,
            "lastFileLabel": None,
            "summary": {},
            "recurring": 0,
            "statusMix": [],
            "ownerMix": [],
            "bar3": [],
            "line6": [],
            "topEntities": [],
            "movers": [],
            "issues": [],
        }

    # apply entity filter (use same cleaning)
    def _clean(lst):
        if not lst: return None
        out = [str(x).strip() for x in lst if str(x).strip() and str(x).lower() != "all"]
        return out or None

    ents = _clean(entity)
    if ents and "Entity" in df.columns:
        df = df[df["Entity"].astype(str).isin(ents)]

    # ensure status present + With Whom
    if "Status" not in df.columns:
        df["Status"] = "Open"
    df["Status"] = df["Status"].astype(str).str.title().replace({"Send Back": "Sent Back"})
    df["With Whom"] = df["Status"].apply(_owner_for_status)

    # overlay responses for THIS period (latest status per rowid)
    overlay = {}
    try:
        _ensure_db()
        with _connect() as con:
            cur = con.execute(
                "SELECT rowid_key, status FROM responses WHERE period=? ORDER BY id DESC",
                (resolved,)
            )
            for rk, st in cur.fetchall():
                if not rk or rk in overlay:
                    continue
                st = (st or "").strip().title().replace("Send Back", "Sent Back")
                overlay[rk] = (st, _owner_for_status(st))
    except Exception:
        pass

    # add rowid and apply overlay
    if "_rowid" not in df.columns:
        df["_rowid"] = df.apply(_rowid, axis=1)
    else:
        mask = df["_rowid"].isna() | (df["_rowid"].astype(str).str.strip() == "")
        df.loc[mask, "_rowid"] = df[mask].apply(_rowid, axis=1)

    if overlay:
        df["Status"] = df.apply(
            lambda r: overlay.get(str(r["_rowid"]), (r["Status"], r.get("With Whom", "")))[0],
            axis=1
        )
        df["With Whom"] = df["Status"].apply(_owner_for_status)

    # ------ a) headline counts + c) status pie
    cats = ["Open", "Submitted", "Sent Back", "Rollforward", "Complete"]
    summary = {c: int((df["Status"] == c).sum()) for c in cats}
    summary["Total"] = int(len(df))

    statusMix = [{"name": c, "value": summary[c]} for c in cats]

    # ------ d) with_whom pie
    owner_counts = df["With Whom"].replace({"": "Complete"}).value_counts(dropna=False)
    ownerMix = [{"name": k, "value": int(v)} for k, v in owner_counts.items()]

    # ------ b) recurring (exists also in previous period)
    recurring = 0
    prev = None
    if resolved in periods:
        idx = periods.index(resolved)
        if idx > 0:
            prev = periods[idx - 1]

    if prev:
        df_prev = df_all[df_all["Period"] == prev].copy()
        if not df_prev.empty:
            if "_rowid" not in df_prev.columns:
                df_prev["_rowid"] = df_prev.apply(_rowid, axis=1)
            prev_keys = set(df_prev["_rowid"].astype(str))
            recurring = int(df["_rowid"].astype(str).isin(prev_keys).sum())

    # ------ e) last 3 periods (bar)
    last3 = periods[-3:] if len(periods) >= 3 else periods[:]
    bar3 = []
    for p in last3:
        d = df_all[df_all["Period"] == p].copy()
        if d.empty:
            bar3.append({"period": p, **{c: 0 for c in cats}})
            continue
        d["Status"] = d["Status"].astype(str).str.title().replace({"Send Back": "Sent Back"})
        counts = {c: int((d["Status"] == c).sum()) for c in cats}
        bar3.append({"period": p, **counts})

    # ------ f) last 6 periods (line)
    last6 = periods[-6:] if len(periods) >= 6 else periods[:]
    line6 = []
    for p in last6:
        d = df_all[df_all["Period"] == p].copy()
        if d.empty:
            line6.append({"period": p, **{c: 0 for c in cats}})
            continue
        d["Status"] = d["Status"].astype(str).str.title().replace({"Send Back": "Sent Back"})
        counts = {c: int((d["Status"] == c).sum()) for c in cats}
        line6.append({"period": p, **counts})

    # ------ g) top entities (by total in current period)
    if "Entity" in df.columns:
        by_ent = df.groupby("Entity").size().reset_index(name="total")
        topEntities = (
            by_ent.sort_values("total", ascending=False)
            .head(10)
            .to_dict(orient="records")
        )
    else:
        topEntities = []

    # ------ h) movers vs previous period
    movers = []
    if prev and "Entity" in df.columns:
        cur_tot = df.groupby("Entity").size().rename("cur_total")
        prev_df = df_all[df_all["Period"] == prev]
        prev_tot = prev_df.groupby("Entity").size().rename("prev_total") if not prev_df.empty else pd.Series(dtype=int)
        mv = pd.concat([cur_tot, prev_tot], axis=1).fillna(0)
        mv["delta"] = mv["cur_total"] - mv["prev_total"]
        movers = (
            mv.reset_index().rename(columns={"index": "entity", "Entity": "entity"})
            .sort_values("delta", key=lambda s: s.abs(), ascending=False)
            .head(10)
            .to_dict(orient="records")
        )

    # ------ i) issue rows (compact normalized set you use in grids)
    # pick the same fields used in Respond tab
    def _get_safe(r, k):
        return "" if pd.isna(r.get(k)) else r.get(k)

    issue_rows = []
    keep = ["Entity", "Account", "Account Code", "Check Type", "Issue Type",
            "Issue Detail", "Correction / Explanation"]
    for _, r in df.fillna("").iterrows():
        issue_rows.append({
            "entity": str(_get_safe(r, "Entity")),
            "account": str(_get_safe(r, "Account")),
            "account_code": str(_get_safe(r, "Account Code") or _get_safe(r, "Account")),
            "check_type": str(_get_safe(r, "Check Type")),
            "issue_type": str(_get_safe(r, "Issue Type")),
            "issue_detail": str(_get_safe(r, "Issue Detail")),
            "corr_exp": str(_get_safe(r, "Correction / Explanation")),
            "status": str(_get_safe(r, "Status")),
            "with_whom": str(_get_safe(r, "With Whom")),
            "period": resolved,
            "_rowid": str(_get_safe(r, "_rowid")),
        })

    # "last refresh" label like other tabs
    last_file_label = None
    try:
        files = (meta or {}).get("files") or []
        ts = None
        for f in files:
            if isinstance(f, dict) and f.get("period") == resolved:
                ts = f.get("ts") or f.get("timestamp")
                break
        if resolved:
            last_file_label = f"{resolved} • {ts}" if ts else resolved
    except Exception:
        pass

    return {
        "period": resolved,
        "lastFileLabel": last_file_label,
        "summary": summary,
        "recurring": recurring,
        "statusMix": statusMix,
        "ownerMix": ownerMix,
        "bar3": bar3,
        "line6": line6,
        "topEntities": topEntities,
        "movers": movers,
        "issues": issue_rows,
    }
