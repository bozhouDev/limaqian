from __future__ import annotations

import asyncio
import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import Request

from .errors import AppError


def generate_session_id() -> str:
    return f"ses_{secrets.token_urlsafe(12)}"


def generate_workspace_token() -> str:
    # 24 random bytes = 192 bits of entropy (> 128-bit requirement)
    return f"wst_{secrets.token_urlsafe(24)}"


def generate_sign_token() -> str:
    # 24 random bytes = 192 bits of entropy (> 128-bit requirement)
    return f"sgt_{secrets.token_urlsafe(24)}"


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def safe_equals(a: str | None, b: str | None) -> bool:
    if a is None or b is None:
        return False
    return hmac.compare_digest(a, b)


def extract_bearer_or_query_token(
    request: Request, allow_query: bool = False
) -> str | None:
    auth = request.headers.get("authorization") or request.headers.get("Authorization")
    if auth:
        parts = auth.strip().split(" ", 1)
        if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
            return parts[1].strip()
    if allow_query:
        q = request.query_params.get("token")
        if q and q.strip():
            return q.strip()
    return None


def get_client_ip(request: Request) -> str:
    cf_ip = request.headers.get("cf-connecting-ip")
    if cf_ip and cf_ip.strip():
        return cf_ip.strip()
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


class SlidingWindowRateLimiter:
    """Thread-safe per-IP sliding window rate limiter."""

    def __init__(self, limit: int, window_seconds: int = 3600) -> None:
        self.limit = limit
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str) -> None:
        if self.limit <= 0:
            return
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            dq = self._hits[key]
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= self.limit:
                raise AppError(
                    429,
                    "rate_limit_exceeded",
                    "当前上传请求过于频繁，请稍后再试",
                )
            dq.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


class ExportLimiter:
    """Async semaphore bounding concurrent PDF/DOCX exports."""

    def __init__(self, max_concurrent: int) -> None:
        self._max_concurrent = max(1, max_concurrent)
        self._sem: asyncio.Semaphore | None = None

    def semaphore(self) -> asyncio.Semaphore:
        if self._sem is None:
            self._sem = asyncio.Semaphore(self._max_concurrent)
        return self._sem
