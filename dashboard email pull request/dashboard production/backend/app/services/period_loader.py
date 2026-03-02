from __future__ import annotations
from pathlib import Path
from typing import Optional, Tuple, List, Dict, Any
from datetime import datetime
import logging
import re
import pandas as pd

from app.utils.config import settings
from app.services.sharepoint_client import Syncer, list_files

log = logging.getLogger("inputs")
log.setLevel(logging.INFO)

CACHE_DIR: Path = settings.cache_path  # Only place we ever read Excel from

# --------- helpers ------------------------------------------------------------

_PERIOD_RGX = re.compile(r"^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2}$", re.I)

MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]
def _period_sort_key(p: str) -> tuple[int, int]:
    m, y = p.split("-")
    return (int(y), MONTHS.index(m.title()))

def _latest_xlsx_in(folder: Path) -> Optional[Path]:
    if not folder.exists():
        return None
    cands = sorted(folder.glob("*.xlsx"), key=lambda p: p.stat().st_mtime, reverse=True)
    return cands[0] if cands else None

def _read_xlsx(path: Path) -> pd.DataFrame:
    try:
        return pd.read_excel(path)
    except Exception as e:
        log.warning("read_excel failed (%s) path=%s", e, path)
        return pd.DataFrame()

# --------- SharePoint discovery ----------------------------------------------

def list_periods_sharepoint() -> List[str]:
    """
    Ask SharePoint which subfolders exist under SP_DOC_LIB and treat any folder
    named like 'Mon-YY' as a period. Sorted descending (latest first).
    """
    root = settings.sp_doc_lib.strip("/ ")
    out: List[str] = []
    try:
        items = list_files(root)  # children of the doc lib folder
        for it in items:
            name = (it.get("name") or "").strip()
            is_folder = it.get("folder") or (it.get("fileSystemInfo") is None and it.get("size") == 0)
            if is_folder and _PERIOD_RGX.match(name):
                out.append(name)
    except Exception as e:
        log.info("list_periods_sharepoint: %s", e)
    out.sort(key=_period_sort_key, reverse=True)
    return out

def list_periods_cached() -> List[str]:
    out = [p.name for p in CACHE_DIR.iterdir() if p.is_dir() and _PERIOD_RGX.match(p.name)]
    out.sort(key=_period_sort_key, reverse=True)
    return out

def current_period() -> Optional[str]:
    remote = list_periods_sharepoint()
    if remote:
        return remote[0]
    cached = list_periods_cached()
    return cached[0] if cached else None

# --------- Sync + Load --------------------------------------------------------

def ensure_period_synced(period: str) -> List[str]:
    """Download all files for <period> from SharePoint into the cache."""
    if not _PERIOD_RGX.match(period):
        raise ValueError("Invalid period format")
    try:
        return Syncer(local_base=str(CACHE_DIR)).sync_period(period)
    except Exception as e:
        log.info("Syncer skipped (%s)", e)
        return []

def load_latest_period_df(period: str | None) -> Tuple[pd.DataFrame, Optional[Path]]:
    """
    Given a period (e.g. 'Aug-25'), make sure it's synced, then read the
    newest *.xlsx in CACHE_DIR/<period>.
    """
    if period is None or period.lower() == "current":
        period = current_period()

    if not period:
        return pd.DataFrame(), None

    ensure_period_synced(period)

    folder = CACHE_DIR / period
    f = _latest_xlsx_in(folder)
    log.info("Latest file chosen for %s: %s", period, f)

    if not f:
        return pd.DataFrame(), None

    try:
        size = f.stat().st_size
        mtime = datetime.fromtimestamp(f.stat().st_mtime).isoformat()
        log.info("Reading Excel: path=%s size=%s mtime=%s", f, size, mtime)
    except Exception:
        pass

    df = _read_xlsx(f)
    return df, f
