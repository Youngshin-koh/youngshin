from __future__ import annotations
import pandas as pd
from pathlib import Path

from app.utils.config import settings
ENTITIES_XLSX = settings.cache_path / "Entities.xlsx"

def _load_entity_master() -> pd.DataFrame:
    if not ENTITIES_XLSX.exists():
        return pd.DataFrame(columns=["code", "name"])
    df = pd.read_excel(ENTITIES_XLSX)
    cols = {str(c).strip().lower(): c for c in df.columns}
    num_col = cols.get("entity number") or list(df.columns)[0]
    name_col = cols.get("entity name") or list(df.columns)[1]
    out = df[[num_col, name_col]].copy()
    out.columns = ["code", "name"]
    out["code"] = out["code"].astype(str).str.strip()
    out["name"] = out["name"].astype(str).str.strip()
    return out

ENTITY_MASTER = _load_entity_master()

def normalize_entities(df: pd.DataFrame) -> pd.DataFrame:
    if "Entity" not in df.columns or ENTITY_MASTER.empty:
        return df
    out = df.merge(ENTITY_MASTER, left_on="Entity", right_on="code", how="left")
    out["Entity"] = out["name"].where(out["name"].notna() & (out["name"].astype(str) != ""), out["Entity"])
    for c in ("code", "name"):
        if c in out.columns:
            out.drop(columns=[c], inplace=True)
    return out
