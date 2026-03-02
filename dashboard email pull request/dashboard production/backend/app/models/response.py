# backend/app/models/response.py
import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parents[2] / "data" / "responses.db"

def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS responses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entity TEXT NOT NULL,
            account_code TEXT NOT NULL,
            check_type TEXT NOT NULL,
            issue_detail TEXT NOT NULL,
            responder TEXT NOT NULL,
            response TEXT NOT NULL,
            status TEXT NOT NULL,
            last_updated TEXT NOT NULL,
            attachment TEXT
        )
    """)
    conn.commit()
    conn.close()

init_db()
