# backend/scripts/backup_incremental.py
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Dict

from .backup_lib import (
    load_config,
    load_state,
    save_state,
    has_changed,
    mon_yy,
    iso_stamp,
    upload_to_sp,
    resolve_attachment_period,
    sp_join,
    get_live_db_path,
)

UTC = timezone.utc


def run() -> Dict[str, int]:
    """
    Incremental backup (every 4 hours):
      - responses.db  -> {SP_BACKUP_ROOT}/{Mon-YY}/responses/incremental/{ISO}/responses.db
      - attachments/* -> {SP_BACKUP_ROOT}/{Mon-YY}/attachments/incremental/{ISO}/{filename}
    Only new/changed files are uploaded, tracked via backup_state.json in DATA_DIR.
    """
    cfg = load_config()
    st = load_state(cfg)

    now = datetime.now(UTC)
    month_label = mon_yy(now)   # e.g., "Jul-25"
    stamp = iso_stamp(now)      # e.g., "2025-07-15T0200Z"

    uploaded = {"db": 0, "attachments": 0}

    # --- choose the live DB (handles responses.db vs Responses.db, etc.)
    live_db = get_live_db_path(cfg, st)
    db_path = live_db if live_db else (cfg.data_dir / "responses.db")

    # --- responses.db incremental
    try:
        if db_path.exists() and has_changed(db_path, st):
            remote = sp_join(cfg.sp_root, month_label, "responses", "incremental", stamp, "responses.db")
            upload_to_sp(db_path, remote)
            uploaded["db"] += 1
    except Exception as e:
        # don't crash the whole run if DB upload fails; next run can retry
        print(f"[backup-incremental] responses.db upload failed: {e}")

    # --- attachments incremental
    at_dir = cfg.data_dir / "attachments"
    if at_dir.exists():
        for p in at_dir.rglob("*"):
            if not p.is_file():
                continue
            try:
                if has_changed(p, st):
                    period = resolve_attachment_period(live_db, p)  # Mon-YY from DB, fallback current month
                    remote = sp_join(cfg.sp_root, period, "attachments", "incremental", stamp, p.name)
                    upload_to_sp(p, remote)
                    uploaded["attachments"] += 1
            except Exception as e:
                print(f"[backup-incremental] attachment upload failed ({p}): {e}")

    # persist incremental state
    save_state(cfg, st)
    return uploaded


if __name__ == "__main__":
    summary = run()
    print(f"[backup-incremental] uploaded: db={summary['db']} attachments={summary['attachments']}")
