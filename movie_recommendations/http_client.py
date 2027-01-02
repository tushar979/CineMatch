"""Shared HTTP client with safe upstream logging, connect/read timeouts, and short retries.

Never logs API keys, tokens, Authorization headers, or query strings containing credentials.
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Any

import requests

logger = logging.getLogger("leep.upstream")

DEFAULT_CONNECT_TIMEOUT = 3.0
DEFAULT_READ_TIMEOUT = 8.0
DEFAULT_TIMEOUT = (DEFAULT_CONNECT_TIMEOUT, DEFAULT_READ_TIMEOUT)
DEFAULT_RETRIES = 2  # initial attempt + 2 retries = up to 3 total attempts
DEFAULT_BACKOFF = (0.3, 0.8)

_RETRYABLE_STATUSES = frozenset({429, 500, 502, 503, 504})

_SESSION_LOCK = threading.Lock()
_SHARED_SESSION: requests.Session | None = None


def get_session() -> requests.Session:
    """Return a thread-safe shared requests.Session with connection pooling."""
    global _SHARED_SESSION
    if _SHARED_SESSION is None:
        with _SESSION_LOCK:
            if _SHARED_SESSION is None:
                session = requests.Session()
                adapter = requests.adapters.HTTPAdapter(pool_connections=16, pool_maxsize=32)
                session.mount("https://", adapter)
                session.mount("http://", adapter)
                _SHARED_SESSION = session
    return _SHARED_SESSION


def log_upstream_failure(
    service: str,
    endpoint: str,
    *,
    status: int | None = None,
    error_type: str | None = None,
    duration_ms: int = 0,
    attempt: int = 1,
    total_attempts: int = 1,
    detail: str = "",
) -> None:
    """Log a single failed upstream call without ever logging keys, tokens, or full URLs."""
    outcome = f"status={status}" if status is not None else f"error={error_type or 'UnknownError'}"
    extra = f" detail={detail}" if detail else ""
    logger.warning(
        "upstream_failure service=%s endpoint=%s %s duration_ms=%d attempt=%d/%d%s",
        service,
        endpoint,
        outcome,
        duration_ms,
        attempt,
        total_attempts,
        extra,
    )


def request_with_retry(
    service: str,
    method: str,
    url: str,
    endpoint: str,
    *,
    timeout: tuple[float, float] = DEFAULT_TIMEOUT,
    retries: int = DEFAULT_RETRIES,
    backoff: tuple[float, ...] = DEFAULT_BACKOFF,
    retry_statuses: frozenset[int] = _RETRYABLE_STATUSES,
    sleep_fn=time.sleep,
    **kwargs: Any,
) -> requests.Response:
    """Perform an HTTP request using the shared session with timeout, backoff retries, and safe logging.

    Returns the final requests.Response on receipt (including non-retryable 4xx/5xx).
    Raises requests.RequestException if every attempt failed with a network/timeout error.
    """
    session = get_session()
    total_attempts = max(1, 1 + retries)
    last_error: requests.RequestException | None = None

    for attempt_index in range(total_attempts):
        attempt = attempt_index + 1
        started = time.monotonic()
        try:
            response = session.request(method, url, timeout=timeout, **kwargs)
        except requests.RequestException as exc:
            duration_ms = int((time.monotonic() - started) * 1000)
            last_error = exc
            log_upstream_failure(
                service,
                endpoint,
                error_type=type(exc).__name__,
                duration_ms=duration_ms,
                attempt=attempt,
                total_attempts=total_attempts,
            )
            if attempt_index < total_attempts - 1:
                delay = backoff[min(attempt_index, len(backoff) - 1)] if backoff else 0.0
                if delay > 0:
                    sleep_fn(delay)
                continue
            raise

        duration_ms = int((time.monotonic() - started) * 1000)
        if response.ok:
            return response

        log_upstream_failure(
            service,
            endpoint,
            status=response.status_code,
            duration_ms=duration_ms,
            attempt=attempt,
            total_attempts=total_attempts,
        )
        if response.status_code in retry_statuses and attempt_index < total_attempts - 1:
            delay = backoff[min(attempt_index, len(backoff) - 1)] if backoff else 0.0
            if response.status_code == 429:
                delay = max(delay, min(2 ** attempt_index, 4))
            if delay > 0:
                sleep_fn(delay)
            continue
        return response

    assert last_error is not None
    raise last_error
