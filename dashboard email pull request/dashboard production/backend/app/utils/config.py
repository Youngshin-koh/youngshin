from __future__ import annotations

import os
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field


def _env_file_for_runtime() -> str | None:
    """
    In production, do NOT load .env from disk.
    Rely on platform env vars (e.g., Azure App Settings / KeyVault injection).
    """
    env = (os.getenv("ENV") or "dev").strip().lower()
    if env in ("dev", "local", "development"):
        return ".env"
    return None


class Settings(BaseSettings):
    # --- SharePoint (Graph) ---
    sp_host: str = Field(default="hunterdouglaseurope.sharepoint.com", alias="SP_HOST")
    sp_site_path: str = Field(default="/sites/teams/EMEAFCC", alias="SP_SITE_PATH")
    sp_doc_lib: str = Field(default="Shared Documents/Dashboard data/Input", alias="SP_DOC_LIB")

    sp_tenant_id: str = Field(default="", alias="SP_TENANT_ID")
    sp_client_id: str = Field(default="", alias="SP_CLIENT_ID")
    sp_client_secret: str = Field(default="", alias="SP_CLIENT_SECRET")
    use_sp_for_admin: bool = Field(default=True, alias="USE_SP_FOR_ADMIN")

    # App data locations (Azure App Service default writeable path patterns)
    data_cache_dir: str = Field(default="/home/site/data/input", alias="DATA_CACHE_DIR")
    data_dir: str = Field(default="/home/site/data", alias="DATA_DIR")

    # Auth
    auth_secret_key: str | None = Field(default=None, alias="AUTH_SECRET_KEY")
    auth_algorithm: str = Field(default="HS256", alias="AUTH_ALGORITHM")
    access_token_expire_minutes: int = Field(default=60 * 8, alias="ACCESS_TOKEN_EXPIRE_MINUTES")

    model_config = SettingsConfigDict(
        env_file=_env_file_for_runtime(),
        env_file_encoding="utf-8",
        extra="ignore",  # ignore unknown envs instead of raising
    )

    @property
    def cache_path(self) -> Path:
        """Resolved & ensured path for cached Excel pulled from SharePoint."""
        p = Path(self.data_cache_dir).expanduser()
        p.mkdir(parents=True, exist_ok=True)
        return p

    def data_path(self) -> Path:
        """Resolved & ensured path for app state (DB, attachments, admin JSONs)."""
        p = Path(self.data_dir).expanduser()
        p.mkdir(parents=True, exist_ok=True)
        return p


settings = Settings()