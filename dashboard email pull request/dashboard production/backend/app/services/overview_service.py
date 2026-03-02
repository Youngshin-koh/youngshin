# backend/app/services/overview_service.py
from __future__ import annotations
from typing import Dict, List, Optional
from datetime import datetime
import pandas as pd

def _norm_col(df: pd.DataFrame, col: str) -> pd.Series:
    if col not in df.columns:
        return pd.Series([], dtype="object")
    return df[col].astype(str).str.strip().str.lower()

def _norm_val(s: Optional[str]) -> str:
    return (s or "").strip().lower()

def filter_issues(df: pd.DataFrame,
                  period: Optional[str] = None,
                  entity: Optional[str] = None,
                  status: Optional[str] = None,
                  check_type: Optional[str] = None) -> pd.DataFrame:
    out = df.copy()
    if period and "period" in out.columns:
        out = out[out["period"].astype(str) == period]
    if entity and "entity" in out.columns:
        out = out[out["entity"].astype(str) == entity]
    if status:
        out = out[_norm_col(out, "status") == _norm_val(status)]
    if check_type:
        out = out[_norm_col(out, "check_type") == _norm_val(check_type)]
    return out

def compute_kpis(df: pd.DataFrame) -> Dict[str, int]:
    if df is None or df.empty:
        return {"total": 0, "open": 0, "complete": 0, "rollforward": 0, "send_back": 0}
    s = _norm_col(df, "status")
    return {
        "total": int(len(df)),
        "open": int((s == "open").sum()),
        "complete": int((s == "complete").sum()),
        "rollforward": int((s == "rollforward").sum()),
        "send_back": int((s == "send back").sum()),
    }

def status_distribution(df: pd.DataFrame) -> List[Dict[str, int]]:
    if df is None or df.empty:
        return []
    s = _norm_col(df, "status")
    counts = s.value_counts()
    order = ["open", "complete", "rollforward", "send back"]
    rows: List[Dict[str, int]] = []
    for key in order:
        if key in counts.index:
            rows.append({"name": key.title(), "value": int(counts[key])})
    other = int(counts.drop(order, errors="ignore").sum())
    if other:
        rows.append({"name": "Other", "value": other})
    return rows

def _periods(df: pd.DataFrame) -> List[str]:
    if "period" not in df.columns:
        return []
    ps = df["period"].astype(str).dropna().unique().tolist()
    ps.sort()
    return ps

def _prev_period(df: pd.DataFrame, period: Optional[str]) -> Optional[str]:
    if not period:
        return None
    ps = _periods(df)
    if period not in ps:
        return None
    i = ps.index(period)
    return ps[i - 1] if i > 0 else None

def compare_by_period(df: pd.DataFrame,
                      period: Optional[str],
                      entity: Optional[str] = None,
                      check_type: Optional[str] = None) -> List[Dict[str, int]]:
    cur_df = filter_issues(df, period=period, entity=entity, check_type=check_type)
    prev = _prev_period(df, period)
    prev_df = filter_issues(df, period=prev, entity=entity, check_type=check_type) if prev else df.iloc[0:0]
    cur = compute_kpis(cur_df)
    prv = compute_kpis(prev_df)
    out = []
    for key, label in [("open", "Open"), ("complete", "Complete"), ("rollforward", "Rollforward")]:
        out.append({"status": label, "current": cur.get(key, 0), "previous": prv.get(key, 0)})
    return out

def trends_over_time(df: pd.DataFrame,
                     entity: Optional[str] = None,
                     check_type: Optional[str] = None,
                     months: int = 12) -> List[Dict[str, int]]:
    base = filter_issues(df, entity=entity, check_type=check_type)
    ps = _periods(base)[-months:]
    rows: List[Dict[str, int]] = []
    for p in ps:
        d = filter_issues(base, period=p)
        k = compute_kpis(d)
        rows.append({"period": p, "open": k["open"], "complete": k["complete"], "rollforward": k["rollforward"]})
    return rows

def detect_rollforward(df: pd.DataFrame,
                       period: Optional[str],
                       entity: Optional[str] = None,
                       check_type: Optional[str] = None) -> List[Dict[str, object]]:
    prev = _prev_period(df, period)
    if not prev:
        return []
    cur_df = filter_issues(df, period=period, entity=entity, check_type=check_type)
    prev_df = filter_issues(df, period=prev, entity=entity, check_type=check_type)
    if cur_df.empty or prev_df.empty or "issue_id" not in cur_df or "issue_id" not in prev_df:
        return []
    cur_open_like = _norm_col(cur_df, "status").isin(["open", "send back", "rollforward"])
    prev_open_like = _norm_col(prev_df, "status").isin(["open", "send back", "rollforward"])
    cur_ids = set(cur_df.loc[cur_open_like, "issue_id"].astype(str))
    prev_ids = set(prev_df.loc[prev_open_like, "issue_id"].astype(str))
    rf_ids = cur_ids & prev_ids
    out = cur_df[cur_df["issue_id"].astype(str).isin(rf_ids)].copy()
    if not out.empty:
        out["rollforward_flag"] = True
    return out.head(500).to_dict(orient="records")

def get_timestamps(df: pd.DataFrame) -> Dict[str, str]:
    last_file_updated = None
    if "file_updated_at" in df.columns:
        try:
            last_file_updated = pd.to_datetime(df["file_updated_at"]).max()
        except Exception:
            last_file_updated = None
    return {
        "last_file_updated": str(last_file_updated) if pd.notna(last_file_updated) else "",
        "last_refreshed": datetime.utcnow().isoformat() + "Z",
    }
