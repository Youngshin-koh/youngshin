from fastapi import APIRouter, Request, BackgroundTasks, HTTPException, status
from fastapi.responses import JSONResponse
from typing import List
import json

from app.services.mail_service import send_bulk_emails
from app.services.auth_service import get_current_user
from app.utils.config import settings

router = APIRouter(prefix="/api/entities", tags=["entities_notify"])


def _require_admin(request: Request) -> dict:
    """
    Require authenticated admin user.
    NOTE:
    - This uses the project's current auth mechanism (X-User-Email header / cookie etc.)
    - If your deployment front-end/SSO sets X-User-Email, users cannot just self-claim role,
      because role is validated against users.json in the server-side data dir.
    """
    user = get_current_user(request)  # raises 401 if unauthenticated / user not found
    if (user.get("role") or "").strip().lower() != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="admin only")
    return user


def load_recipients_for_entity(entity_id: str) -> List[str]:
    """
    Load recipients mapping from the app data directory (writeable in App Service).
    File path: <DATA_DIR>/entity_access.json
    """
    base = settings.data_path()
    access_file = base / "entity_access.json"

    if access_file.exists():
        with access_file.open("r", encoding="utf-8") as f:
            mapping = json.load(f)
        return mapping.get(entity_id, [])
    return []


@router.post("/{entity_id}/notify")
async def notify_entity(entity_id: str, request: Request, background_tasks: BackgroundTasks):
    _require_admin(request)

    recipients = load_recipients_for_entity(entity_id)
    if not recipients:
        return JSONResponse({"message": "No recipients for this entity"})

    payload = await request.json()
    subject = payload.get("subject", f"[Update] {entity_id} updated")
    html = payload.get("html", f"<p>{entity_id} updated.</p>")

    # BackgroundTasks runs in-process; ok for small sends.
    background_tasks.add_task(send_bulk_emails, recipients, subject, html)

    return {"message": "Emails scheduled", "recipients": recipients}