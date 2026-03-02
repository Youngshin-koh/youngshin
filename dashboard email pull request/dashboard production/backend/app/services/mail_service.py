# backend/app/services/mail_service.py
from __future__ import annotations

import os
import time
import logging
import smtplib
import socket
from email.message import EmailMessage
from typing import List, Dict, Optional, Tuple

logger = logging.getLogger(__name__)

SMTP_HOST = os.getenv("SMTP_HOST", "").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", "587").strip() or "587")
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_PASS = os.getenv("SMTP_PASS", "").strip()
FROM_EMAIL = os.getenv("FROM_EMAIL", "no-reply@example.com").strip()

# TLS/SSL 옵션
SMTP_USE_TLS = os.getenv("SMTP_USE_TLS", "true").strip().lower() in ("1", "true", "yes", "y")
SMTP_USE_SSL = os.getenv("SMTP_USE_SSL", "false").strip().lower() in ("1", "true", "yes", "y")

# 속도 제한(메일트랩 free는 보통 초당 제한이 빡셈)
# 예: 1.0 이면 1초에 1통 수준 (권장)
SMTP_MIN_INTERVAL_SEC = float(os.getenv("SMTP_MIN_INTERVAL_SEC", "1.1").strip() or "1.1")

# 재시도
SMTP_MAX_RETRIES = int(os.getenv("SMTP_MAX_RETRIES", "3").strip() or "3")
SMTP_RETRY_BACKOFF_SEC = float(os.getenv("SMTP_RETRY_BACKOFF_SEC", "2.0").strip() or "2.0")


class MailConfigError(RuntimeError):
    pass


def _validate_config() -> None:
    if not SMTP_HOST:
        raise MailConfigError("SMTP_HOST is not set")
    if not FROM_EMAIL:
        raise MailConfigError("FROM_EMAIL is not set")


def _connect_smtp() -> smtplib.SMTP:
    """
    SMTP 연결을 하나 만들고 반환.
    - SSL 사용 시 SMTP_SSL
    - 아니면 SMTP + (옵션) STARTTLS
    """
    timeout = 30
    if SMTP_USE_SSL:
        smtp: smtplib.SMTP = smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=timeout)
    else:
        smtp = smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=timeout)

    smtp.ehlo()
    if (not SMTP_USE_SSL) and SMTP_USE_TLS:
        try:
            smtp.starttls()
            smtp.ehlo()
        except Exception as e:
            # 로컬/테스트에서 TLS가 없을 수도 있어서 로그만 남기고 진행 가능하게
            logger.warning("STARTTLS failed or not available: %s", e)

    if SMTP_USER:
        smtp.login(SMTP_USER, SMTP_PASS)

    return smtp


def _build_message(to_email: str, subject: str, html_body: str) -> EmailMessage:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = FROM_EMAIL
    msg["To"] = to_email

    # text/plain 기본 파트
    msg.set_content("This is an HTML email. Please view in an HTML-capable client.")
    msg.add_alternative(html_body, subtype="html")
    return msg


def _is_retryable_smtp_error(e: Exception) -> bool:
    # Mailtrap: (550, b'5.7.0 Too many emails per second...')
    if isinstance(e, smtplib.SMTPDataError):
        return True
    if isinstance(e, (smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError)):
        return True
    if isinstance(e, (socket.timeout, TimeoutError)):
        return True
    return False


def send_bulk_emails(to_list: List[str], subject: str, html_body: str) -> List[Dict]:
    """
    동기 방식 다건 전송:
    - 연결 1번 만들고 재사용 (메일별 connect/close 안 함)
    - 메일 간 최소 간격(SMTP_MIN_INTERVAL_SEC) 적용
    - retryable 에러는 백오프 재시도
    """
    _validate_config()

    # 중복 제거 + 공백 제거
    cleaned = []
    seen = set()
    for e in to_list:
        em = (e or "").strip()
        if not em:
            continue
        key = em.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(em)

    results: List[Dict] = []
    if not cleaned:
        return results

    smtp: Optional[smtplib.SMTP] = None
    last_sent_at = 0.0

    def _ensure_interval():
        nonlocal last_sent_at
        now = time.time()
        wait = (last_sent_at + SMTP_MIN_INTERVAL_SEC) - now
        if wait > 0:
            time.sleep(wait)

    try:
        smtp = _connect_smtp()

        for email in cleaned:
            attempt = 0
            while True:
                attempt += 1
                try:
                    _ensure_interval()
                    msg = _build_message(email, subject, html_body)
                    smtp.send_message(msg)
                    last_sent_at = time.time()

                    results.append({"email": email, "status": "sent"})
                    break

                except Exception as e:
                    logger.exception("Failed to send email to %s (attempt %s/%s)", email, attempt, SMTP_MAX_RETRIES)

                    # 재시도 불가 or 최대 재시도 초과
                    if (not _is_retryable_smtp_error(e)) or (attempt >= SMTP_MAX_RETRIES):
                        results.append({"email": email, "status": "failed", "error": str(e)})
                        break

                    # 재시도: 백오프
                    time.sleep(SMTP_RETRY_BACKOFF_SEC * attempt)

                    # 연결이 끊긴 케이스면 재연결 시도
                    if isinstance(e, (smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError)):
                        try:
                            try:
                                smtp.quit()
                            except Exception:
                                pass
                            smtp = _connect_smtp()
                        except Exception as re:
                            logger.exception("Reconnect failed: %s", re)
                            # 재연결도 실패하면 실패 처리
                            results.append({"email": email, "status": "failed", "error": f"Reconnect failed: {re}"})
                            break

    finally:
        if smtp:
            try:
                smtp.quit()
            except Exception:
                pass

    return results