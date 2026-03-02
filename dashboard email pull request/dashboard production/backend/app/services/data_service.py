from __future__ import annotations

from functools import lru_cache
import sqlite3, re, io
from datetime import datetime, timezone
from pathlib import Path
from app.utils.config import settings
from typing import Dict, Any, List, Tuple, Optional
import numpy as np


import pandas as pd

import re
from datetime import datetime

PERIOD_PATTERNS = [
    ("%b-%y", re.compile(r"^[A-Za-z]{3}-\d{2}$")),  # Jul-25
    ("%b %y", re.compile(r"^[A-Za-z]{3}\s\d{2}$")),
]
def parse_period_key(s: str) -> datetime:
    s = (s or "").strip()
    for fmt, rx in PERIOD_PATTERNS:
        if rx.match(s):
            try:
                return datetime.strptime(s, fmt)
            except Exception:
                pass
    for fmt in ("%Y-%m", "%Y_%m", "%Y%m"):
        try:
            return datetime.strptime(s, fmt)
        except Exception:
            continue
    return datetime.min

# ---- Paths ----
CACHE_DIR = settings.cache_path
DATA_DIR = settings.data_path()

INPUT_ROOT = CACHE_DIR
RESPONSES_DB = DATA_DIR / "responses.db"
FILE_GLOB = "Validations_Summary_*.xlsx"

MERGE_KEYS = ["Entity", "Account Code", "Check Type", "Issue Detail"]

def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def _norm_status(s: Optional[str]) -> str:
    if not s:
        return "Open"
    s = str(s).strip().title()
    return "Sent Back" if s == "Send Back" else s

def _safe_str(x: Any) -> str:
    return "" if pd.isna(x) else str(x)

def _list_period_dirs(root: Path) -> List[Path]:
    if not root.exists():
        return []
    dirs = [d for d in root.iterdir() if d.is_dir()]
    # sort chronologically using your parse_period_key()
    return sorted(dirs, key=lambda d: parse_period_key(d.name))

def _latest_file_in(dirpath: Path, pattern: str) -> Optional[Path]:
    files = sorted(dirpath.glob(pattern), key=lambda p: p.stat().st_mtime)
    return files[-1] if files else None

def _read_excel_best_sheet(path: Path) -> pd.DataFrame:
    preferred = [
        "Summary","Violations Summary","Validations Summary",
        "EPM_Validation","EPM_Reporting","EPM_Movement","EPM_Threshold",
        "All","Issues",
    ]
    try:
        xls = pd.ExcelFile(path)
    except Exception as e:
        print(f"[data_service] open fail {path}: {e}")
        return pd.DataFrame()

    for nm in preferred:
        if nm in xls.sheet_names:
            try:
                df = pd.read_excel(xls, nm)
                if not df.empty: return df
            except Exception as e:
                print(f"[data_service] read fail {nm}: {e}")

    for nm in xls.sheet_names:
        try:
            df = pd.read_excel(xls, nm)
            if not df.empty:
                cols = set(map(str, df.columns))
                if len(cols & {"Entity","Account","Account Code","Check Type","Issue Detail","Status"}) >= 2:
                    return df
        except Exception as e:
            print(f"[data_service] read any fail {nm}: {e}")

    try:
        return pd.read_excel(xls, xls.sheet_names[0])
    except Exception as e:
        print(f"[data_service] final fail {path}: {e}")
        return pd.DataFrame()

def _score_match(name: str, keywords: List[str]) -> int:
    n = name.lower()
    return sum(1 for kw in keywords if re.search(rf"\b{re.escape(kw)}\b", n) or kw in n)

def _pick_best(df: pd.DataFrame, keywords: List[str], exclude: List[str] = []) -> Optional[str]:
    best, score = None, 0
    for c in df.columns:
        if str(c) in exclude: continue
        s = _score_match(str(c), keywords)
        if s > score:
            best, score = str(c), s
    return best

def _pick_textiest(df: pd.DataFrame, exclude: List[str]) -> Optional[str]:
    best, best_len = None, 0.0
    for c in df.columns:
        cname = str(c)
        if cname in exclude: continue
        s = df[cname].astype(str).str.len().mean(skipna=True)
        if pd.notna(s) and s > best_len:
            best, best_len = cname, s
    return best

def _coerce_issue_columns(raw: pd.DataFrame) -> pd.DataFrame:
    if raw is None or raw.empty:
        return pd.DataFrame(columns=MERGE_KEYS + ["Status","With Whom","Correction / Explanation"])

    alias_map = {
        # Entity
        "entity":"Entity","company":"Entity","entity_code":"Entity","entity code":"Entity",
        # Account
        "account":"Account Code","account code":"Account Code","account_code":"Account Code",
        "gl_account":"Account Code","gl account":"Account Code","gl":"Account Code",
        # Check Type
        "check_type":"Check Type","check type":"Check Type","check":"Check Type","category":"Check Type",
        "type":"Check Type","exception type":"Check Type","validation type":"Check Type","group":"Check Type",
        # Issue Detail
        "issue_detail":"Issue Detail","issue details":"Issue Detail","issue detail":"Issue Detail",
        "issue":"Issue Detail","issues":"Issue Detail","message":"Issue Detail","description":"Issue Detail",
        "exception":"Issue Detail","exception text":"Issue Detail","exception message":"Issue Detail",
        "validation":"Issue Detail","validation message":"Issue Detail","validation result":"Issue Detail",
        "detail":"Issue Detail","details":"Issue Detail","reason":"Issue Detail","commentary":"Issue Detail",
        # Issue Type (preserve exact Excel text)
       "issue type":"Issue Type","issue_type":"Issue Type","issuetype":"Issue Type",
        # Status/With Whom/Explanation
        "status":"Status","with_whom":"With Whom","with whom":"With Whom","owner":"With Whom",
        "correction / explanation":"Correction / Explanation","correction":"Correction / Explanation",
        "explanation":"Correction / Explanation","action":"Correction / Explanation","comment":"Correction / Explanation",
        "remarks":"Correction / Explanation","response":"Correction / Explanation",
    }

    cols_lc = {str(c).strip().lower(): c for c in raw.columns}
    out = pd.DataFrame()

    for src_lc, canon in alias_map.items():
        if src_lc in cols_lc:
            out[canon] = raw[cols_lc[src_lc]]

    # Ensure canonical columns exist
    for canon in MERGE_KEYS + ["Status","With Whom","Correction / Explanation","Issue Type"]:
        if canon not in out.columns:
           out[canon] = ""


    # Fallbacks
    chosen = set()
    chosen.update([c for c in out.columns if c in raw.columns])

    if (out["Check Type"] == "").all():
        best_ct = _pick_best(raw, ["check","type","category","exception","validation","group"], exclude=list(chosen))
        if best_ct:
            out["Check Type"] = raw[best_ct].apply(_safe_str); chosen.add(best_ct)

    if (out["Issue Detail"] == "").all():
        best_id = _pick_best(raw, ["issue","detail","message","description","exception","validation","result","text"], exclude=list(chosen))
        if not best_id:
            best_id = _pick_textiest(raw, exclude=list(chosen|{"Entity","Account Code","Check Type","Status","With Whom"}))
        if best_id:
            out["Issue Detail"] = raw[best_id].apply(_safe_str); chosen.add(best_id)

    if (out["Account Code"] == "").all():
        best_ac = _pick_best(raw, ["account","gl"], exclude=list(chosen))
        if best_ac:
            out["Account Code"] = raw[best_ac].apply(_safe_str); chosen.add(best_ac)

    for c in out.columns:
        out[c] = out[c].apply(_safe_str).str.strip()
    out["Status"] = out["Status"].apply(_norm_status)

    mask_keep = (out["Entity"] != "") | (out["Account Code"] != "") | (out["Issue Detail"] != "")
    out = out[mask_keep].reset_index(drop=True)
    return out

def _read_latest_file_in_folder(folder: Path) -> Tuple[pd.DataFrame, float, str, Optional[Path]]:
    latest = _latest_file_in(folder, FILE_GLOB)
    if latest is None:
        return pd.DataFrame(columns=MERGE_KEYS + ["Status","With Whom","Correction / Explanation"]), folder.stat().st_mtime, folder.name, None
    df_raw = _read_excel_best_sheet(latest)
    df = _coerce_issue_columns(df_raw)
    df["Period"] = folder.name
    # Format last modified time of the *latest file* in this folder
    df["PeriodTS"] = datetime.fromtimestamp(latest.stat().st_mtime).isoformat(timespec="seconds")
    return df, folder.stat().st_mtime, folder.name, latest

def _load_issues_from_input() -> Tuple[pd.DataFrame, Dict[str, Any]]:
    all_rows, periods = [], []
    for d in _list_period_dirs(INPUT_ROOT):
        try:
            df, ts, period, _ = _read_latest_file_in_folder(d)
            if not df.empty:
                all_rows.append(df); periods.append((period, ts))
        except Exception as e:
            print(f"[data_service] folder fail {d}: {e}")
    if not all_rows:
        meta = {"last_sync": _now_iso(), "source": str(INPUT_ROOT), "files": [], "count": 0, "periods": []}
        return pd.DataFrame(columns=MERGE_KEYS + ["Status","With Whom","Correction / Explanation","Period","PeriodTS"]), meta
    issues = pd.concat(all_rows, ignore_index=True)

    periods_sorted = [p for p,_ in sorted(periods, key=lambda x: x[1])]
    files_meta = []    
    for d in _list_period_dirs(INPUT_ROOT):
        latest = _latest_file_in(d, FILE_GLOB)
        if latest:
            # parse timestamp from filename
            name = latest.name
            # example: Validations_Summary_Jul_25_2025-08-08 14-07.xlsx
            ts = None
            m = re.search(r"(\d{4}-\d{2}-\d{2})[ _](\d{2})-(\d{2})", name)
            if m:
               ts = f"{m.group(1)} {m.group(2)}:{m.group(3)}"
            else:
               ts = datetime.fromtimestamp(latest.stat().st_mtime).strftime("%Y-%m-%d %H:%M")
            files_meta.append({"period": d.name, "ts": ts})

    meta = {
        "last_sync": _now_iso(),
        "source": str(INPUT_ROOT),
        "files": files_meta,
        "count": len(issues),
        "periods": periods_sorted,
    }
    return issues, meta

def _latest_responses_df() -> pd.DataFrame:
    if not RESPONSES_DB.exists():
        return pd.DataFrame(columns=["entity","account_code","check_type","issue_detail","responder","response","status","last_updated","attachment"])
    try:
        con = sqlite3.connect(RESPONSES_DB)
        df = pd.read_sql_query("""
            SELECT period, entity, account_code, check_type, issue_detail,
                   responder, response, status, last_updated, attachment,
                   ROWID as _rowid
            FROM responses
        """, con)
        con.close()
    except Exception as e:
        print(f"[data_service] db read fail: {e}")
        return pd.DataFrame(columns=["entity","account_code","check_type","issue_detail","responder","response","status","last_updated","attachment"])

    if df.empty: return df
    for c in df.columns:
        df[c] = df[c].apply(_safe_str).str.strip()
    if "status" in df.columns:
        df["status"] = df["status"].apply(_norm_status)

    def _ts(s: str) -> float:
        try:
            return datetime.fromisoformat(s.replace("Z","+00:00")).timestamp()
        except Exception:
            return 0.0

    df["_ts"] = df["last_updated"].map(_ts) if "last_updated" in df.columns else df.get("_rowid", 0)
    df = df.sort_values(["entity","account_code","check_type","issue_detail","_ts"])
    latest = df.groupby(["entity","account_code","check_type","issue_detail"], as_index=False).tail(1).reset_index(drop=True)
    return latest

def _apply_filters(df: pd.DataFrame, entity: Optional[str], check_type: Optional[str],
                   status: Optional[str], with_whom: Optional[str], period: Optional[str]) -> pd.DataFrame:
    if df is None or df.empty: return df
    if entity:
        if isinstance(entity, list):
           df = df[df["Entity"].isin(entity)]
        else:
           df = df[df["Entity"] == entity]
    if check_type: df = df[df["Check Type"] == check_type]
    if status: df = df[df["Status"] == _norm_status(status)]
    if with_whom: df = df[df["With Whom"] == with_whom]
    if period: df = df[df["Period"] == period]
    return df

def load_merged_data(entity: Optional[str], check_type: Optional[str], status: Optional[str],
                     with_whom: Optional[str], period: Optional[str]) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    issues, meta = _load_issues_from_input()
    if issues is None or issues.empty:
        meta["count"] = 0; meta.setdefault("periods", [])
        return issues, meta

    for c in MERGE_KEYS + ["Status","With Whom","Correction / Explanation","Period","PeriodTS"]:
        if c not in issues.columns: issues[c] = ""

    responses = _latest_responses_df()
    if not responses.empty:
        issues["_ek"], issues["_ac"], issues["_ct"], issues["_id"] = issues["Entity"], issues["Account Code"], issues["Check Type"], issues["Issue Detail"]
        resp = responses.rename(columns={
            "entity":"_ek","account_code":"_ac","check_type":"_ct","issue_detail":"_id",
            "status":"_resp_status","responder":"_resp_by","response":"_resp_text",
            "last_updated":"_resp_when","attachment":"_resp_attach","period":"_resp_period",
        })
        merged = issues.merge(resp, on=["_ek","_ac","_ct","_id"], how="left")
        def _status_carry_logic(r):
            resp = _safe_str(r.get("_resp_status"))
            if not resp:
                return _norm_status(r["Status"])
            resp_period = _safe_str(r.get("period")) or _safe_str(r.get("_resp_period"))
            issue_period = _safe_str(r.get("Period"))
            # If last known status is COMPLETE but from a different period, reset to Open
            if resp.lower() == "complete" and resp_period and issue_period and resp_period != issue_period:
                return "Open"
            return _norm_status(resp)

        merged["Status"] = merged.apply(_status_carry_logic, axis=1)

        merged = merged.drop(columns=[c for c in ["_ek","_ac","_ct","_id"] if c in merged.columns])
    else:
        merged = issues.copy()

    for c in ["Entity","Account Code","Check Type","Issue Detail","Status","With Whom","Correction / Explanation","Period"]:
        if c in merged.columns: merged[c] = merged[c].apply(_safe_str).str.strip()
    if "Status" in merged.columns: merged["Status"] = merged["Status"].apply(_norm_status)

    # --- Ownership transition derived from Status ---
    # We always derive owner from the effective Status to keep UI consistent.
    def _owner_from_status(s: str) -> str:
        s = _safe_str(s).lower()
        if s == "submitted":
            return "Zone Controlling Team"
        if s in ("send back", "sent back"):
            return "Entity Controller"
        if s == "complete":
            return ""
        # default for open/others
        return "Entity Controller"

    if "With Whom" not in merged.columns:
        merged["With Whom"] = ""

    merged["With Whom"] = merged.apply(
        lambda r: _owner_from_status(r.get("Status", "")),
        axis=1,
    )

    merged = _apply_filters(merged, entity, check_type, status, with_whom, period)

    if not merged.empty:
        sort_cols = ["PeriodTS"] + MERGE_KEYS if "PeriodTS" in merged.columns else MERGE_KEYS
        merged = merged.sort_values(sort_cols).groupby(["Period"] + MERGE_KEYS, as_index=False).tail(1).reset_index(drop=True)

    meta["count"] = len(merged)

    # Show ALL available period folders in the dropdown, chronologically sorted
    all_periods = [d.name for d in _list_period_dirs(INPUT_ROOT)]
    meta["periods"] = sorted(all_periods, key=parse_period_key)

    # Attach raw Excel columns (robust & JSON-safe)
    STANDARD_COLS = {
        "Entity", "Account Code", "Check Type", "Issue Detail",
        "Status", "With Whom", "Period"
    }
    # Exclude internal/overlay/helper columns
    EXCLUDE_PREFIXES = ("_resp", "_key", "_rowid", "_ek", "_ac", "_ct", "_id")

    excel_cols = [
        c for c in merged.columns
        if c not in STANDARD_COLS and not any(c.startswith(p) for p in EXCLUDE_PREFIXES)
    ]

    def _py(v):
        # make values JSON-serializable & skip empties
        if v is None or (isinstance(v, float) and np.isnan(v)):
            return None
        if isinstance(v, np.generic):  # np.int64, np.float64, etc.
            return v.item()
        return v

    if excel_cols:
        # Build one dict per row with only the excel columns that are present & not-null
        records = merged[excel_cols].to_dict(orient="records")
        merged["_excel"] = [
            {k: _py(val) for k, val in rec.items() if _py(val) is not None}
            for rec in records
        ]
    else:
        merged["_excel"] = [{} for _ in range(len(merged))]


    return merged, meta

# -------------------------
# Export with ALL source columns
# -------------------------
def _read_raw_latest_for_period(period: str) -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Return (raw_df, coerced_df) for the latest workbook in a period folder."""
    folder = INPUT_ROOT / period
    _, _, _, latest = _read_latest_file_in_folder(folder)
    if latest is None:
        return pd.DataFrame(), pd.DataFrame()
    raw = _read_excel_best_sheet(latest)
    coerced = _coerce_issue_columns(raw)
    return raw, coerced

def export_raw_rows(entity: Optional[str], check_type: Optional[str], status: Optional[str],
                    with_whom: Optional[str], period: Optional[str]) -> pd.DataFrame:
    """
    Return a DataFrame containing ALL original columns from the source workbook(s),
    filtered by the same predicates as the Respond table.
    """
    merged, meta = load_merged_data(entity, check_type, status, with_whom, period)
    if merged is None or merged.empty:
        return pd.DataFrame()

    periods = sorted(merged["Period"].dropna().unique().tolist())
    out_frames: List[pd.DataFrame] = []

    for p in periods:
        raw, coerced = _read_raw_latest_for_period(p)
        if raw.empty or coerced.empty:
            continue

        # Take keys for this period from merged
        keys = merged.loc[merged["Period"] == p, MERGE_KEYS].copy()
        keys = keys.dropna().drop_duplicates()

        if keys.empty:
            continue

        # Join on canonical keys: find rows in coerced matching our keys, then pick those rows in raw
        # Build a join index on coerced
        tmp = coerced.reset_index().rename(columns={"index": "_row"})
        joined = tmp.merge(keys, how="inner", on=MERGE_KEYS)
        if joined.empty:
            continue

        raw_rows = raw.iloc[joined["_row"].tolist()].copy()
        # Add Period column for context
        raw_rows.insert(0, "Period", p)
        out_frames.append(raw_rows)

    if not out_frames:
        return pd.DataFrame()

    return pd.concat(out_frames, ignore_index=True)

ENTITY_MASTER_PATH = CACHE_DIR / "Entities.xlsx"

try:
    ENTITY_MASTER = pd.read_excel(ENTITY_MASTER_PATH)

    # Normalize column names just in case
    ENTITY_MASTER.columns = ENTITY_MASTER.columns.str.strip()

    # We want a single list combining number + name
    if "Entity Number" in ENTITY_MASTER.columns and "Entity Name" in ENTITY_MASTER.columns:
        ENTITY_MASTER["FullName"] = ENTITY_MASTER["Entity Number"].astype(str).str.strip() + " - " + ENTITY_MASTER["Entity Name"].astype(str).str.strip()
    elif "Entity Name" in ENTITY_MASTER.columns:
        ENTITY_MASTER["FullName"] = ENTITY_MASTER["Entity Name"].astype(str).str.strip()
    else:
        ENTITY_MASTER["FullName"] = []
except Exception as e:
    print("Failed to load Entities.xlsx:", e)
    ENTITY_MASTER = pd.DataFrame(columns=["FullName"])
