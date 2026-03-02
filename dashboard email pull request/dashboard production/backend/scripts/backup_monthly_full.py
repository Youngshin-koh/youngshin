# backend/scripts/backup_monthly_full.py
from __future__ import annotations

from datetime import datetime, timezone

from .backup_lib import load_config, upload_to_sp, mon_yy, sp_join

UTC = timezone.utc


def run(force: bool = False):
    cfg = load_config()
    now = datetime.now(UTC)

    # Only run on configured day-of-month unless forced
    if not force and now.day != cfg.monthly_dom:
        return

    month_label = mon_yy(now)
    date_str = now.strftime("%Y-%m-%d")

    db_path = cfg.data_dir / "responses.db"
    if db_path.exists():
        remote = sp_join(cfg.sp_root, month_label, "responses", "monthly", date_str, "responses.db")
        upload_to_sp(db_path, remote)


if __name__ == "__main__":
    run()
