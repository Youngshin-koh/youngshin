# backend/app/utils/data_loader.py
from pathlib import Path
import pandas as pd
from typing import List

INPUT_ROOT = Path(__file__).resolve().parents[2] / "data" / "input"

# Try to map common column names from the old Streamlit files to canonical names we use now
COLUMN_ALIASES = {
    "entity": ["entity", "Entity", "ENT", "Company"],
    "account_code": ["account_code", "Account", "GL", "GLAccount", "Account Code"],
    "check_type": ["check_type", "CheckType", "Check Type"],
    "issue_detail": ["issue_detail", "Issue", "IssueDetail", "Issue Detail", "Exception", "Description"],
    "with_whom": ["with_whom", "WithWhom", "With Whom", "Owner", "Responsible", "Assignee", "Controller"],
}


LAST_SYNC_TIMESTAMP = None


def _first_existing(colnames: List[str], df_columns: List[str]) -> str | None:
    for name in colnames:
        if name in df_columns:
            return name
    return None

def _normalize_columns(df: pd.DataFrame) -> pd.DataFrame:
    cols = {c: c for c in df.columns}
    lower = {c.lower().strip(): c for c in df.columns}

    mapped = {}
    for canon, aliases in COLUMN_ALIASES.items():
        # build a lower->real map for this df
        match = None
        for a in aliases:
            if a in df.columns:
                match = a
                break
            if a.lower() in lower:
                match = lower[a.lower()]
                break
        if match:
            mapped[canon] = match

    # Require the 4 core columns, else skip
    for req in ("entity", "account_code", "check_type", "issue_detail"):
        if req not in mapped:
            raise ValueError(f"Missing required column for {req}")

    out = pd.DataFrame({
        "entity": df[mapped["entity"]].astype(str).str.strip(),
        "account_code": df[mapped["account_code"]].astype(str).str.strip(),
        "check_type": df[mapped["check_type"]].astype(str).str.strip(),
        "issue_detail": df[mapped["issue_detail"]].astype(str).str.strip(),
    })
    if "with_whom" in mapped:
        out["with_whom"] = df[mapped["with_whom"]].astype(str).str.strip()
    else:
        out["with_whom"] = ""

    return out

def load_violations() -> pd.DataFrame:
    """
    Walks backend/data/input/** and loads all .xlsx/.xls files,
    normalizes to: entity, account_code, check_type, issue_detail, with_whom
    """
    if not INPUT_ROOT.exists():
        return pd.DataFrame(columns=["entity","account_code","check_type","issue_detail","with_whom"])

    files = list(INPUT_ROOT.rglob("*.xlsx")) + list(INPUT_ROOT.rglob("*.xls"))
    frames: list[pd.DataFrame] = []
    for f in files:
        try:
            # Try first sheet; if there is a sheet named like 'violations', prefer it
            xl = pd.ExcelFile(f)
            sheet = xl.sheet_names[0]
            for s in xl.sheet_names:
                if "violation" in s.lower() or "issues" in s.lower() or "exceptions" in s.lower():
                    sheet = s
                    break
            df = xl.parse(sheet)
            if df.empty:
                continue
            frames.append(_normalize_columns(df))
        except Exception:
            # ignore bad files; we can log later if needed
            continue
    if not frames:
        return pd.DataFrame(columns=["entity","account_code","check_type","issue_detail","with_whom"])
    all_df = pd.concat(frames, ignore_index=True).drop_duplicates()
    return all_df
