from fastapi import APIRouter, Depends, Query, HTTPException
from typing import Optional, List, Dict, Any
import pandas as pd
import sqlite3
import traceback
from datetime import datetime
import os
import numpy as np

from ..services.auth_service import get_current_user
from ..services.data_service import load_merged_data

router = APIRouter()

# ---- Constants ----
BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RESPONSES_DB_PATH = os.path.join(BASE_DIR, "data", "responses.db")
RESPONSES_TABLE = "responses"
MERGE_KEYS = ["Entity", "Account Code", "Check Type", "Issue Detail"]

# ---- Utilities ----
def to_python_type(obj):
    """Recursively convert numpy types to Python types for JSON serialization."""
    if isinstance(obj, (np.generic,)):
        return obj.item()
    if isinstance(obj, dict):
        return {k: to_python_type(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [to_python_type(v) for v in obj]
    return obj

def is_all(val: Optional[str]) -> bool:
    """Returns True if the incoming filter means 'no filter'."""
    if val is None:
        return True
    s = str(val).strip().lower()
    return s in ("", "all", "any", "everything")

def normalize_columns(df: pd.DataFrame) -> pd.DataFrame:
    """Ensure column names match merge keys regardless of casing or spacing."""
    df = df.copy()
    df.columns = [c.strip() for c in df.columns]
    return df.rename(columns={
        "entity": "Entity",
        "entity_name": "Entity",
        "Entity Name": "Entity",
        "account_code": "Account Code",
        "account": "Account_Code",
        "check_type": "Check Type",
        "issue_detail": "Issue Detail",
    })

def _allowed_entities(current_user: dict) -> set[str]:
    from . import admin as admin_router
    eg_map = {g["name"]: set(g.get("entities", [])) for g in admin_router.load_entity_groups()}
    ent = set((current_user.get("entities") or []))
    for g in (current_user.get("entity_groups") or []):
        ent |= eg_map.get(g, set())
    return ent


def owner_for_status(s: str) -> str:
    return {
        "Open": "Entity Controller",
        "Submitted": "Zone Controlling Team",
        "Complete": "",
        "Sent Back": "Entity Controller",
        "Rollforward": "Entity Controller",
    }.get(s, "Entity Controller")

def load_responses() -> pd.DataFrame:
    """Load responses from SQLite and rename columns for merging."""
    if not os.path.exists(RESPONSES_DB_PATH):
        # Return empty frame with the right columns so merges never fail.
        cols = MERGE_KEYS + ["Status", "Responder", "Response", "Last Updated"]
        return pd.DataFrame(columns=cols)
    conn = sqlite3.connect(RESPONSES_DB_PATH)
    try:
        df = pd.read_sql(f"SELECT * FROM {RESPONSES_TABLE}", conn)
    finally:
        conn.close()
    if df.empty:
        cols = MERGE_KEYS + ["Status", "Responder", "Response", "Last Updated"]
        return pd.DataFrame(columns=cols)
    df = df.rename(columns={
        "entity": "Entity",
        "account_code": "Account_Code",
        "check_type": "Check Type",
        "issue_detail": "Issue Detail",
        "status": "Status",
    })
    return df

# ---- Route ----
@router.get("/overview", response_model=dict)
def get_overview(
    period: Optional[str] = Query(None),       # "Current" | "All" | specific label | None
    entity: Optional[str] = Query(None),       # "All" or value
    status: Optional[str] = Query(None),       # "All" or value
    check_type: Optional[str] = Query(None),   # "All" or value
    with_whom: Optional[str] = Query(None),    # "All" or value
    current_user: dict = Depends(get_current_user),
):
    try:
        # 1) Load issues
        df, meta = load_merged_data()
        df = normalize_columns(df)

        role = (current_user.get("role") or "").strip().lower()
        if role not in {"admin", "zone controller"}:
            allowed = _allowed_entities(current_user)
            if allowed:
                df = df[df["Entity"].astype(str).isin(allowed)]
            else:
                df = df.iloc[0:0]


        if "period" not in df.columns:
            raise HTTPException(status_code=500, detail="Data missing 'period' column.")

        # 2) Determine current and previous periods
        periods_sorted: List[str] = sorted(map(str, meta.get("periods", [])))
        if not periods_sorted:
            # Return empty but well-formed response
            empty = {
                "kpis": {"total": 0, "open": 0, "complete": 0, "rollforward": 0, "send_back": 0},
                "pie": [
                    {"name": "Open", "value": 0},
                    {"name": "Complete", "value": 0},
                    {"name": "Rollforward", "value": 0},
                    {"name": "Send Back", "value": 0},
                ],
                "compare": [
                    {"status": "Open", "current": 0, "previous": 0},
                    {"status": "Complete", "current": 0, "previous": 0},
                    {"status": "Rollforward", "current": 0, "previous": 0},
                ],
                "trend": [],
                "summary": [],
                "rollforward": [],
                "top_entities": [],
                "timestamps": {
                    "last_file_updated": meta.get("last_file_updated"),
                    "last_refreshed": datetime.utcnow().isoformat(),
                },
                "insights": "No data available.",
            }
            return empty

        # Interpret period input
        if is_all(period) or str(period).strip().lower() == "current":
            curr_period = periods_sorted[-1]
        else:
            # Specific label passed from UI; validate and use
            if str(period) not in periods_sorted:
                raise HTTPException(status_code=400, detail=f"Invalid period: {period}")
            curr_period = str(period)

        prev_period = periods_sorted[-2] if len(periods_sorted) > 1 else None
        # If the chosen current period is not the most recent, pick its predecessor as prev
        if curr_period in periods_sorted:
            idx = periods_sorted.index(curr_period)
            prev_period = periods_sorted[idx - 1] if idx > 0 else None

        # 3) Slice frames
        df_cur = normalize_columns(df[df["period"] == curr_period].copy())
        df_prev = normalize_columns(df[df["period"] == prev_period].copy()) if prev_period else pd.DataFrame()

        # 4) Load & merge responses
        resp_df = load_responses()
        for key in MERGE_KEYS:
            for frame in (df_cur, df_prev, resp_df):
                if key not in frame.columns:
                    frame[key] = None

        if not resp_df.empty:
            df_cur = df_cur.merge(resp_df, on=MERGE_KEYS, how="left", suffixes=("", "_resp"))
            if not df_prev.empty:
                df_prev = df_prev.merge(resp_df, on=MERGE_KEYS, how="left", suffixes=("", "_resp"))

        # 5) Ensure essential columns exist
        for frame in (df_cur, df_prev):
            if "Status" not in frame.columns:
                frame["Status"] = "Open"
            frame["Status"] = frame["Status"].fillna("Open")
            if "Effective Status" not in frame.columns:
                frame["Effective Status"] = frame["Status"]
            if "With Whom" not in frame.columns:
                frame["With Whom"] = frame["Status"].apply(owner_for_status)

        # 6) Entity-level security (non-admin only)
        allowed_entities = set(current_user.get("entities", []))
        if current_user.get("role") != "admin" and allowed_entities:
            df_cur = df_cur[df_cur["Entity"].isin(allowed_entities)]
            if not df_prev.empty:
                df_prev = df_prev[df_prev["Entity"].isin(allowed_entities)]

        # 7) Apply filters — ignore "All"
        def apply_filters(data: pd.DataFrame) -> pd.DataFrame:
            out = data
            if not is_all(entity):
                out = out[out["Entity"] == entity]
            if not is_all(check_type):
                out = out[out["Check Type"] == check_type]
            if not is_all(status):
                out = out[out["Status"] == status]
            if not is_all(with_whom):
                out = out[out["With Whom"] == with_whom]
            return out

        df_cur = apply_filters(df_cur)
        df_prev = apply_filters(df_prev)

        # (Re)assert essential columns (safety net after filters)
        for frame in (df_cur, df_prev):
            if "Status" not in frame.columns:
                frame["Status"] = "Open"
            if "Effective Status" not in frame.columns:
                frame["Effective Status"] = frame["Status"]
            if "With Whom" not in frame.columns:
                frame["With Whom"] = frame["Status"].apply(owner_for_status)

        # 8) KPIs
        def compute_kpis(d: pd.DataFrame) -> Dict[str, int]:
            return {
                "Total": int(len(d)),
                "Open": int((d["Effective Status"] == "Open").sum()),
                "Complete": int((d["Effective Status"] == "Complete").sum()),
                "Rollforward": int((d["Effective Status"] == "Rollforward").sum()),
                "Send Back": int((d["Status"] == "Send Back").sum()),
            }

        kpi_cur = compute_kpis(df_cur)
        kpi_prev = compute_kpis(df_prev) if not df_prev.empty else {k: 0 for k in kpi_cur}

        # 9) Pie
        pie_data = [
            {"name": "Open", "value": kpi_cur["Open"]},
            {"name": "Complete", "value": kpi_cur["Complete"]},
            {"name": "Rollforward", "value": kpi_cur["Rollforward"]},
            {"name": "Send Back", "value": kpi_cur["Send Back"]},
        ]

        # 10) Compare
        compare_data = [
            {"status": "Open", "current": kpi_cur["Open"], "previous": kpi_prev["Open"]},
            {"status": "Complete", "current": kpi_cur["Complete"], "previous": kpi_prev["Complete"]},
            {"status": "Rollforward", "current": kpi_cur["Rollforward"], "previous": kpi_prev["Rollforward"]},
        ]

        # 11) Trend (last 6)
        last6 = periods_sorted[-6:]
        trend_rows = []
        for p in last6:
            d = normalize_columns(df[df["period"] == p].copy())
            if "Status" not in d.columns:
                d["Status"] = "Open"
            if "Effective Status" not in d.columns:
                d["Effective Status"] = d["Status"]
            trend_rows.append({
                "period": p,
                "open": int((d["Effective Status"] == "Open").sum()),
                "complete": int((d["Effective Status"] == "Complete").sum()),
                "rollforward": int((d["Effective Status"] == "Rollforward").sum()),
            })

        # 12) Top entities
        top_entities: List[Dict[str, Any]] = []
        if not df_cur.empty:
            open_by_ent = (
                df_cur.assign(is_open=(df_cur["Effective Status"] == "Open").astype(int))
                     .groupby("Entity")
                     .agg(open_count=("is_open", "sum"), total=("is_open", "size"))
                     .reset_index()
            )
            open_by_ent["open_pct"] = ((open_by_ent["open_count"] / open_by_ent["total"]) * 100).round(1)
            open_by_ent = open_by_ent.sort_values("open_count", ascending=False).head(10)
            top_entities = open_by_ent.rename(columns={
                "Entity": "label",
                "open_count": "value",
                "open_pct": "pct",
            })[["label", "value", "pct"]].to_dict(orient="records")

        # 13) Rollforward table
        rollforward_rows = []
        if "Effective Status" in df_cur.columns:
            rollforward_rows = df_cur[df_cur["Effective Status"] == "Rollforward"].to_dict(orient="records")

        # 14) Final payload (compatible with your Overview.tsx expectations)
        result = {
            "kpis": {
                "total": kpi_cur["Total"],
                "open": kpi_cur["Open"],
                "complete": kpi_cur["Complete"],
                "rollforward": kpi_cur["Rollforward"],
                "send_back": kpi_cur["Send Back"],
            },
            "pie": pie_data,
            "compare": compare_data,
            "trend": trend_rows,
            "summary": df_cur.to_dict(orient="records"),
            "rollforward": rollforward_rows,
            "top_entities": top_entities,
            "timestamps": {
                "last_file_updated": meta.get("last_file_updated"),
                "last_refreshed": datetime.utcnow().isoformat(),
            },
            "insights": f"Open issues moved from {kpi_prev['Open']} to {kpi_cur['Open']}.",
        }

        return to_python_type(result)

    except Exception as e:
        print("ERROR in /dashboard/overview:", str(e))
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Internal Server Error: {e}")
