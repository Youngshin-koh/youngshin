# backend/app/services/sharepoint_client.py
from __future__ import annotations

import os
import logging
from io import BytesIO
from typing import List, Dict, Any, Optional
from urllib.parse import quote

import requests

from ..utils.config import settings

log = logging.getLogger("sharepoint")

# ─── Configuration ────────────────────────────────────────────────────────────────

TENANT_ID       = settings.sp_tenant_id
CLIENT_ID       = settings.sp_client_id
CLIENT_SECRET   = settings.sp_client_secret
SHAREPOINT_HOST = settings.sp_host          # e.g. "contoso.sharepoint.com"
SITE_PATH       = settings.sp_site_path     # e.g. "/sites/Finance"
DOC_LIB         = settings.sp_doc_lib       # e.g. "Shared Documents" or "Shared Documents/Dashboard data/Input"

# ─── Path Helpers ────────────────────────────────────────────────────────────────

def _lib_subpath(doc_lib: str) -> str:
    """
    For Microsoft Graph 'drive/root:/<path>' calls, the path must be RELATIVE to
    the Document Library's drive root. The drive root typically equals
    'Shared Documents'. If the configured doc_lib is either:
      - "Shared Documents"                -> return ""
      - "Shared Documents/<subfolder>"    -> return "<subfolder>"
      - "<custom lib>"                    -> return "<custom lib>" (as-is)
    """
    s = (doc_lib or "").strip("/ ")
    s_lower = s.lower()
    if not s:
        return ""
    if s_lower == "shared documents":
        return ""
    prefix = "shared documents/"
    if s_lower.startswith(prefix):
        return s[len(prefix):]
    return s  # custom libraries are used as-is (Graph resolves them under drive root)

def _join_rel(*parts: Optional[str]) -> str:
    """Join URL path segments ignoring empties, no leading slash."""
    return "/".join([p.strip("/ ") for p in parts if p and p.strip("/ ")])


# ─── Authentication Helpers (to Microsoft Graph) ────────────────────────────────

def get_access_token() -> str:
    """
    App-only client credentials flow for Microsoft Graph.
    """
    url = f"https://login.microsoftonline.com/{TENANT_ID}/oauth2/v2.0/token"
    headers = {"Content-Type": "application/x-www-form-urlencoded"}
    data = {
        "grant_type":    "client_credentials",
        "client_id":     CLIENT_ID,
        "client_secret": CLIENT_SECRET,
        "scope":         "https://graph.microsoft.com/.default",
    }
    resp = requests.post(url, headers=headers, data=data, timeout=60)
    resp.raise_for_status()
    return resp.json()["access_token"]

_SITE_ID_CACHE: Optional[str] = None

def get_site_id(token: str) -> str:
    """
    Resolve the site ID from host + path (cached for the process lifetime).
    """
    global _SITE_ID_CACHE
    if _SITE_ID_CACHE:
        return _SITE_ID_CACHE
    url = f"https://graph.microsoft.com/v1.0/sites/{SHAREPOINT_HOST}:{SITE_PATH}"
    headers = {"Authorization": f"Bearer {token}"}
    resp = requests.get(url, headers=headers, timeout=60)
    resp.raise_for_status()
    _SITE_ID_CACHE = resp.json()["id"]
    return _SITE_ID_CACHE


# ─── Listing & Download (paths are RELATIVE to drive root) ─────────────────────

def list_files(token: str, folder_path: str) -> List[Dict[str, Any]]:
    """
    List items under a folder whose path is RELATIVE TO THE DOCUMENTS DRIVE ROOT.

    Examples of folder_path:
      ""                                   -> the Documents drive root
      "Dashboard data/Input"               -> subfolder under Shared Documents
      "Dashboard data/Input/Jul-25"        -> a month folder
    """
    site_id = get_site_id(token)
    rel = quote((folder_path or "").strip("/"), safe="/")
    if rel:
        url = f"https://graph.microsoft.com/v1.0/sites/{site_id}/drive/root:/{rel}:/children"
    else:
        url = f"https://graph.microsoft.com/v1.0/sites/{site_id}/drive/root/children"

    resp = requests.get(url, headers={"Authorization": f"Bearer {token}"}, timeout=120)
    resp.raise_for_status()
    return resp.json().get("value", [])


def download_file_as_bytesio(drive_relative_path: str) -> BytesIO:
    """
    Download a file whose path is RELATIVE TO THE DOCUMENTS DRIVE ROOT.
    e.g. "Dashboard data/Input/Jul-25/Validations_Summary_Jul_25.xlsx"
    """
    token = get_access_token()
    site_id = get_site_id(token)

    encoded = quote(drive_relative_path.strip("/"), safe="/")
    url = f"https://graph.microsoft.com/v1.0/sites/{site_id}/drive/root:/{encoded}:/content"
    headers = {"Authorization": f"Bearer {token}"}
    resp = requests.get(url, headers=headers, timeout=300)
    resp.raise_for_status()
    return BytesIO(resp.content)


# ─── Upload Helper (path relative to drive root) ───────────────────────────────

def upload_file_from_bytesio(sharepoint_path: str, bytes_io: BytesIO):
    """
    Upload the given BytesIO to the specified path under the drive root.
    sharepoint_path must be RELATIVE to drive root, e.g. "Dashboard data/Input/Jul-25/file.xlsx"
    """
    token = get_access_token()
    site_id = get_site_id(token)
    url = f"https://graph.microsoft.com/v1.0/sites/{site_id}/drive/root:/{quote(sharepoint_path.strip('/'))}:/content"
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/octet-stream",
    }
    bytes_io.seek(0)
    resp = requests.put(url, headers=headers, data=bytes_io.read(), timeout=300)
    resp.raise_for_status()


# ─── High-Level Sync (period folder to local cache) ────────────────────────────

class SharePointClient:
    """
    Simple helper to pull folders into a local 'data/input/<month>' tree.
    Uses the same path rules (relative to drive root).
    """
    def __init__(self):
        self.local_base = os.path.abspath(
            os.path.join(os.path.dirname(__file__), "..", "..", "data", "input")
        )

    def download_month_folder(self, month: Optional[str] = None) -> List[str]:
        token = get_access_token()
        lib_rel = _lib_subpath(DOC_LIB)  # "" or "Dashboard data/Input" etc.

        if month:
            folders = [month]
        else:
            # List folders in the configured library root
            items = list_files(token, lib_rel)
            folders = [item["name"] for item in items if item.get("folder")]

        downloaded: List[str] = []
        for fol in folders:
            month_dir = os.path.join(self.local_base, fol)
            os.makedirs(month_dir, exist_ok=True)

            folder_rel = _join_rel(lib_rel, fol)
            remote_items = list_files(token, folder_rel)
            for itm in remote_items:
                if itm.get("folder") or itm.get("type") == "folder":
                    continue
                name = itm.get("name") or itm.get("fileName") or itm.get("displayName")
                if not name:
                    continue
                file_rel = _join_rel(folder_rel, name)
                bio = download_file_as_bytesio(file_rel)
                local_path = os.path.join(month_dir, name)
                with open(local_path, "wb") as f:
                    f.write(bio.read())
                downloaded.append(local_path)

        return downloaded


# ─── Syncer (used by admin endpoints) ──────────────────────────────────────────

from pathlib import Path

class Syncer:
    """
    Downloads files for a given period from SharePoint into a local cache.
    `list_files(token, folder_path)` expects a path RELATIVE to the drive root.
    """

    def __init__(self, local_base: str, doc_lib: Optional[str] = None):
        self.local_base = Path(local_base)
        self.doc_lib = (doc_lib or getattr(settings, "sp_doc_lib", "Shared Documents")).strip("/ ")

    def sync_period(self, period: str) -> List[str]:
        local_dir = self.local_base / period
        local_dir.mkdir(parents=True, exist_ok=True)

        token = get_access_token()

        # Build RELATIVE folder path under the drive root
        lib_rel = _lib_subpath(self.doc_lib)                       # "" or "Dashboard data/Input"
        folder_rel = _join_rel(lib_rel, period)                    # e.g. "Dashboard data/Input/Jul-25"

        # 1) List files in the period folder
        entries: List[Dict[str, Any]] = list_files(token, folder_rel)

        downloaded: List[str] = []
        for it in entries:
            if it.get("folder") or it.get("type") == "folder":
                continue

            name = it.get("name") or it.get("fileName") or it.get("displayName")
            if not name:
                continue

            # 2) Download by RELATIVE path from drive root
            file_rel = _join_rel(folder_rel, name)  # e.g. "Dashboard data/Input/Jul-25/file.xlsx"
            try:
                bio = download_file_as_bytesio(file_rel)
                target = local_dir / name
                target.write_bytes(bio.getvalue())
                downloaded.append(str(target))
                log.info("Downloaded: %s -> %s", file_rel, target)
            except Exception as e:
                log.info("[Syncer] Skip %s: %s", file_rel, e)

        return downloaded
