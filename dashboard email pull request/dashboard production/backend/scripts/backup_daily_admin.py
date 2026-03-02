# backend/scripts/backup_daily_admin.py
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from .backup_lib import load_config, upload_to_sp, mon_yy, sp_join

UTC = timezone.utc


def run():
    cfg = load_config()
    now = datetime.now(UTC)
    month_label = mon_yy(now)
    date_str = now.strftime("%Y-%m-%d")

    # users.json
    users = cfg.data_dir / "users.json"
    if users.exists():
        remote = sp_join(cfg.sp_root, month_label, "admin", "daily", date_str, "users.json")
        upload_to_sp(users, remote)

    # admin/*.json
    admin_dir = cfg.data_dir / "admin"
    if admin_dir.exists():
        for p in admin_dir.glob("*.json"):
            remote = sp_join(cfg.sp_root, month_label, "admin", "daily", date_str, p.name)
            upload_to_sp(p, remote)


if __name__ == "__main__":
    run()
