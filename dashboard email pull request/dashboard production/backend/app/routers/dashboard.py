from fastapi import APIRouter, Depends, HTTPException, Query
from typing import List, Dict, Any
from datetime import datetime
import math

from ..services.auth_service import get_current_user
from ..services.data_service import load_merged_data

from typing import List, Dict, Any, Optional
import pandas as pd
import re


router = APIRouter()

def _safe(val, default=0):
    try:
        if val is None or (isinstance(val, float) and math.isnan(val)):
            return default
        return val
    except Exception:
        return default

def _allowed_entities(user: dict) -> set[str]:
    from . import admin as admin_router
    eg_map = {g["name"]: set(g.get("entities", [])) for g in admin_router.load_entity_groups()}
    ent = set((user.get("entities") or []))
    for g in (user.get("entity_groups") or []):
        ent |= eg_map.get(g, set())
    return ent


def _value_counts(rows: List[Dict[str, Any]], key: str) -> Dict[str, int]:
    out: Dict[str, int] = {}
    for r in rows:
        k = str(_safe(r.get(key), ""))
        out[k] = out.get(k, 0) + 1
    return dict(sorted(out.items(), key=lambda x: (-x[1], x[0])))

def _top_n(d: Dict[str, int], n: int) -> List[Dict[str, Any]]:
    items = list(d.items())[:n]
    return [{"label": k, "value": v} for k, v in items]

def _coerce_rows(df) -> List[Dict[str, Any]]:
    """Accepts a pandas DataFrame or list[dict]. Returns list[dict]."""
    if df is None:
        return []
    if isinstance(df, list):
        return [dict(x) for x in df]
    # assume pandas
    return [dict(x) for _, x in df.iterrows()]

def _status_key(v: str) -> str:
    v = (v or "").strip()
    if v.lower().startswith("roll"):
        return "Rollforward"
    if v.lower().startswith("comp"):
        return "Complete"
    if v.lower().startswith("sent back"):
        return "Sent Back"
    if v.lower().startswith("subm"):
        return "Submitted"
    return "Open"

def _period_key(row: Dict[str, Any]) -> str:
    p = (row.get("period") or "").strip()
    if p:
        return p
    dt = row.get("last_updated") or row.get("created")
    if not dt:
        return "Unknown"
    try:
        if isinstance(dt, str):
            dt = datetime.fromisoformat(dt.replace("Z", "+00:00"))
        return dt.strftime("%Y-%m")
    except Exception:
        return "Unknown"

# --- Period helpers (Mon-YY) ---
_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
def _prev_period_label(mon_yy: Optional[str]) -> Optional[str]:
    if not mon_yy or "-" not in mon_yy:
        return None
    m, y = mon_yy.split("-", 1)
    m = m.title()
    if m not in _MONTHS:
        return None
    yi = int(y)
    mi = _MONTHS.index(m)
    if mi == 0:
        return f"Dec-{(yi-1)%100:02d}"
    return f"{_MONTHS[mi-1]}-{yi:02d}"

def _norm(s: Optional[str]) -> str:
    return (s or "").strip().lower()

def _status_norm(s: Optional[str]) -> str:
    x = _norm(s)
    # unify variants
    if x in ("sent back", "send back"):
        return "send back"
    if x == "submitted":
        return "submitted"
    if x == "complete" or x == "completed":
        return "complete"
    if x == "open":
        return "open"
    if x == "rollforward":
        return "rollforward"
    return x

def _first_exist(d: Dict[str, Any], names: List[str], default: str = "") -> str:
    for n in names:
        if n in d and pd.notna(d[n]) and str(d[n]).strip() != "":
            return str(d[n]).strip()
    return default

def _build_key(row: pd.Series) -> str:
    """
    Match key = Entity + Account + Check Type + Issue Type
    We accept several column variants but prefer:
      Entity, Account Code (or Account), Check Type, Issue Type
    """
    entity = _first_exist(row, ["Entity", "Entity Name"])
    account = _first_exist(row, ["Account Code", "Account", "Account_Code", "account_code"])
    check_type = _first_exist(row, ["Check Type", "Check_Type", "check_type"])
    issue_type = _first_exist(row, ["Issue Type", "Issue_Type", "issue_type"])
    return "||".join([entity, account, check_type, issue_type]).lower()

@router.get("/summary")
def get_summary(
    user: Dict = Depends(get_current_user),
    period: str | None = Query(None, description="Optional period filter, e.g., 2025-07")
):
    """
    Returns aggregate KPIs for the Overview tab.
    Filters to latest available period if no period is specified.
    """
    try:
        df, meta = load_merged_data()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to load issues: {e}")

    rows = _coerce_rows(df)

    role = (user.get("role") or "").strip().lower()
    if role not in {"admin", "zone controller"}:
        allowed = _allowed_entities(user)
        rows = [r for r in rows if str(r.get("Entity") or r.get("entity") or "").strip() in allowed]


    # Get available periods from meta or derive
    periods = meta.get("periods") or sorted({r.get("period", "") for r in rows if r.get("period")})
    periods = [p for p in periods if p]  # remove blanks
    periods.sort()

    # Default to latest period
    selected_period = period or (periods[-1] if periods else None)

    # Filter rows to selected period
    if selected_period:
        rows = [r for r in rows if r.get("period") == selected_period]

    # Normalize statuses
    for r in rows:
        r["status_norm"] = _status_key(r.get("status"))

    total = len(rows)
    by_status = _value_counts(rows, "status_norm")

    kpis = {
        "total": total,
        "open": by_status.get("Open", 0),
        "submitted": by_status.get("Submitted", 0),
        "sent_back": by_status.get("Sent Back", 0),
        "complete": by_status.get("Complete", 0),
        "rollforward": by_status.get("Rollforward", 0),
    }

    by_check_type = _value_counts(rows, "check_type")
    check_type_list = _top_n(by_check_type, 8)

    open_rows = [r for r in rows if r.get("status_norm") == "Open"]
    top_entities = _top_n(_value_counts(open_rows, "entity"), 10)

    # Simple trend: last 6 periods for open/complete
    trend_map: Dict[str, Dict[str, int]] = {}
    for r in rows:
        p = _period_key(r)
        d = trend_map.setdefault(p, {"open": 0, "complete": 0})
        s = r["status_norm"]
        if s == "Open":
            d["open"] += 1
        elif s == "Complete":
            d["complete"] += 1

    trend_periods = sorted(trend_map.keys())[-6:]
    trend = [{"period": p, **trend_map[p]} for p in trend_periods]

    return {
        "kpis": kpis,
        "by_check_type": check_type_list,
        "top_entities": top_entities,
        "trend": trend,
        "issues": rows,  # pass full rows for table & Excel
        "periods": periods,
        "selected_period": selected_period,
        "last_sync": meta.get("last_sync"),
    }

@router.get("/entity-summary")
def entity_summary(
    user: Dict = Depends(get_current_user),
    period: str | None = Query(None, description="Target period label e.g. 'Jul-25'")
):
    """
    Per-entity counts for:
      open, send_back, rollforward_prev, rollforward_curr, submitted, complete, total
    + all_complete flag.
    All logic is local to this endpoint (no global mutations).
    """
    try:
        # Pull merged data once (standard loader used everywhere else)
        df, meta = load_merged_data(entity=None, check_type=None, status=None, with_whom=None, period=None)

        role = (user.get("role") or "").strip().lower()
        if role not in {"admin", "zone controller"}:
            allowed = _allowed_entities(user)
            if not df.empty:
                df = df[df["Entity"].astype(str).isin(allowed)]


    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to load issues: {e}")

    # If nothing is loaded, return empty (no side-effects)
    if df is None or df.empty:
        return {"period": "", "rows": []}

    # -----------------------------
    # Local helpers (scoped only)
    # -----------------------------
    _MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
    def _norm(s: Any) -> str:
        return ("" if s is None else str(s)).strip()

    def _status_norm(s: Any) -> str:
        x = _norm(s).lower()
        if not x:                      # local default only (does NOT change df globally)
            return "open"
        if x in ("send back", "sent back"):
            return "send back"
        if x in ("complete", "completed"):
            return "complete"
        if x == "submitted":
            return "submitted"
        if x == "rollforward":
            return "rollforward"
        if x == "open":
            return "open"
        return "open"                  # unknowns treated as open for counting only

    def _key(row: pd.Series) -> str:
        # Match key: Entity + Account + Check Type + Issue Type
        # Use aliases if needed, but do not mutate original df columns.
        def first(names: list[str]) -> str:
            for n in names:
                if n in row and pd.notna(row[n]) and str(row[n]).strip():
                    return str(row[n]).strip()
            return ""
        entity = first(["Entity", "Entity Name"])
        account = first(["Account Code", "Account", "Account_Code", "account_code"])
        check_t = first(["Check Type", "Check_Type", "check_type"])
        issue_t = first(["Issue Type", "Issue_Type", "issue_type"])
        return "||".join([entity, account, check_t, issue_t]).lower()

    def _prev_period_label(mon_yy: str | None) -> str | None:
        if not mon_yy or "-" not in mon_yy:
            return None
        m, y = mon_yy.split("-", 1)
        m = m.title()
        if m not in _MONTHS:
            return None
        yi = int(y)
        mi = _MONTHS.index(m)
        return f"{'Dec' if mi==0 else _MONTHS[mi-1]}-{(yi-1)%100:02d}" if mi == 0 else f"{_MONTHS[mi-1]}-{yi:02d}"

    # -----------------------------
    # Pick the period safely (no global effects)
    # -----------------------------
    if "Period" not in df.columns:
        # No period info in data — safe, explicit empty
        return {"period": "", "rows": []}

    # build sorted list of periods like ['Jul-25', 'Aug-25']
    periods = sorted({str(p) for p in df["Period"] if pd.notna(p)})
    if not periods:
        return {"period": "", "rows": []}

    def to_tuple(s: str):
        m, y = s.split("-", 1)
        return (int(y), _MONTHS.index(m.title()))

    # Resolve "current" to latest known
    sel_period = (period or "").strip()
    if not sel_period or sel_period.lower() == "current":
        sel_period = sorted(periods, key=to_tuple)[-1]

    prev_period = _prev_period_label(sel_period)

    # Slice current / previous frames without modifying global df
    cur = df[df["Period"] == sel_period].copy()
    prv = df[df["Period"] == prev_period].copy() if prev_period else df.iloc[0:0].copy()

    # Local normalized status & key (series only for this endpoint)
    cur["_status"] = cur["Status"].map(_status_norm) if "Status" in cur.columns else "open"
    cur["_key"]    = cur.apply(_key, axis=1)

    if not prv.empty:
        prv["_status"] = prv["Status"].map(_status_norm) if "Status" in prv.columns else "open"
        prv["_key"]    = prv.apply(_key, axis=1)

    # Keys that were rollforward last period
    prev_roll_keys: set[str] = set()
    if not prv.empty:
        prev_roll_keys = set(prv.loc[prv["_status"] == "rollforward", "_key"].astype(str))

    # Compute counts per entity (no mutation of original columns)
    def entity_name(row: pd.Series) -> str:
        return row["Entity"] if "Entity" in row and str(row["Entity"]).strip() else row.get("Entity Name", "")

    cur["_entity"] = cur.apply(entity_name, axis=1)

    is_open      = cur["_status"] == "open"
    is_sendback  = cur["_status"] == "send back"
    is_submit    = cur["_status"] == "submitted"
    is_complete  = cur["_status"] == "complete"
    is_roll_curr = cur["_status"] == "rollforward"
    is_roll_prev = cur["_key"].isin(prev_roll_keys)

    grp = cur.groupby("_entity", dropna=False)

    rows: list[dict] = []
    for ent, g in grp:
        idx = g.index
        open_cnt      = int(is_open.loc[idx].sum())
        send_back_cnt = int(is_sendback.loc[idx].sum())
        submit_cnt    = int(is_submit.loc[idx].sum())
        complete_cnt  = int(is_complete.loc[idx].sum())
        roll_curr_cnt = int(is_roll_curr.loc[idx].sum())
        roll_prev_cnt = int(is_roll_prev.loc[idx].sum())
        total_cnt     = int(len(g))

        rows.append({
            "entity": ent,
            "open": open_cnt,
            "send_back": send_back_cnt,
            "rollforward_prev": roll_prev_cnt,
            "rollforward_curr": roll_curr_cnt,
            "submitted": submit_cnt,
            "complete": complete_cnt,
            "total": total_cnt,
            "all_complete": (total_cnt > 0 and complete_cnt == total_cnt),
        })

    rows.sort(key=lambda r: (str(r["entity"]).lower()))
    return {"period": sel_period, "rows": rows}
