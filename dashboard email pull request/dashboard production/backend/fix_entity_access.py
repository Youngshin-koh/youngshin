from pathlib import Path
import json
from app.utils.config import settings

ENTITY = "E_005"
EMAIL = "k.youngshin@hde.nl"

p = Path(settings.data_path()) / "entity_access.json"
p.parent.mkdir(parents=True, exist_ok=True)

mapping = {}
if p.exists():
    mapping = json.loads(p.read_text(encoding="utf-8-sig") or "{}")

lst = mapping.get(ENTITY) or []
lst_lower = [x.lower() for x in lst]
if EMAIL.lower() not in lst_lower:
    lst.append(EMAIL)

mapping[ENTITY] = lst

p.write_text(json.dumps(mapping, indent=2), encoding="utf-8")
print("✅ updated:", p)
print(json.dumps(mapping, indent=2))