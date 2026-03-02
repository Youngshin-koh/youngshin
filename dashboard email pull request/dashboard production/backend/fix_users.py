from pathlib import Path
import json

from app.utils.config import settings

EMAIL = "k.youngshin@hde.nl"
FIRST = "Youngshin"
LAST = "Koh"
ROLE = "admin"

data_dir = Path(settings.data_path())
users_path = data_dir / "users.json"

data_dir.mkdir(parents=True, exist_ok=True)

if users_path.exists():
    txt = users_path.read_text(encoding="utf-8-sig")
    users = json.loads(txt) if txt.strip() else []
else:
    users = []

# upsert
found = False
for u in users:
    if (u.get("email","").lower() == EMAIL.lower()):
        u["email"] = EMAIL
        u["first"] = u.get("first") or FIRST
        u["last"] = u.get("last") or LAST
        u["role"] = u.get("role") or ROLE
        found = True
        break

if not found:
    users.append({
        "email": EMAIL,
        "first": FIRST,
        "last": LAST,
        "role": ROLE,
        "password_hash": ""  # 이 프로젝트는 X-User-Email 방식이라 비워도 됨
    })

# write WITHOUT BOM
users_path.write_text(json.dumps(users, indent=2), encoding="utf-8")

print("✅ updated:", users_path)
print(json.dumps(users, indent=2))