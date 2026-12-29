"""Accounts: sign-up, sign-in and session tokens. Standard library only."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import AuthError, ConflictError, ForbiddenError, NotFoundError, RateLimitError, ValidationError
from app.models import AuthSession, Project, User, Video
from app.models.base import utcnow_naive

_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
_SCRYPT = {"n": 2**14, "r": 8, "p": 5, "maxmem": 64 * 1024 * 1024}


# --- Passwords ---------------------------------------------------------
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    return f"scrypt${salt.hex()}${hashlib.scrypt(password.encode(), salt=salt, **_SCRYPT).hex()}"


def verify_password(password: str, stored: str) -> bool:
    _, salt, digest = stored.split("$")
    actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), **_SCRYPT)
    return hmac.compare_digest(actual.hex(), digest)


#: Checked when the email is unknown, so both cases take equally long.
_UNKNOWN_USER_HASH = hash_password(secrets.token_hex(16))


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# --- Rate limits -------------------------------------------------------
class RateLimiter:
    """At most ``limit`` events per key in ``seconds``. In memory: the API is one process."""

    def __init__(self, limit: int, seconds: float) -> None:
        self.limit, self.seconds = limit, seconds
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _recent(self, key: str) -> deque[float]:
        events = self._events[key]
        while events and events[0] < time.monotonic() - self.seconds:
            events.popleft()
        return events

    def check(self, key: str) -> None:
        with self._lock:
            blocked = len(self._recent(key)) >= self.limit
            for old in [k for k in self._events if not self._recent(k)]:
                del self._events[old]
        if blocked:
            raise RateLimitError("Too many attempts. Wait a few minutes and try again.")

    def add(self, key: str) -> None:
        with self._lock:
            self._recent(key).append(time.monotonic())

    def clear(self) -> None:
        with self._lock:
            self._events.clear()


failed_sign_ins = RateLimiter(limit=10, seconds=15 * 60)
sign_ups = RateLimiter(limit=20, seconds=60 * 60)


# --- Accounts ----------------------------------------------------------
def _clean_email(email: str) -> str:
    cleaned = email.strip().lower()
    if len(cleaned) > 254 or not _EMAIL.fullmatch(cleaned):
        raise ValidationError("Enter a valid email address.")
    return cleaned


def _find_user(session: Session, email: str) -> User | None:
    return session.scalar(select(User).where(User.email == email))


def sign_up(session: Session, email: str, password: str, code: str = "") -> User:
    settings = get_settings()
    if not settings.allow_signup:
        raise ForbiddenError("New accounts are turned off on this server.")
    sign_ups.check("all")
    sign_ups.add("all")
    if settings.signup_code and not hmac.compare_digest(
        code.strip().encode(), settings.signup_code.encode()
    ):
        raise ForbiddenError("That sign-up code is not correct.")
    user = User(email=_clean_email(email), password_hash=hash_password(password))
    session.add(user)
    try:
        session.flush()
    except IntegrityError:
        session.rollback()
        raise ConflictError("An account with this email already exists. Sign in instead.") from None
    return user


def sign_in(session: Session, email: str, password: str) -> User:
    key = email.strip().lower()
    failed_sign_ins.check(key)
    user = _find_user(session, key)
    correct = verify_password(password, user.password_hash if user else _UNKNOWN_USER_HASH)
    if user is None or not correct:
        failed_sign_ins.add(key)
        raise AuthError("Wrong email or password.")
    return user


def set_password(session: Session, email: str, password: str) -> None:
    """Replace a password and sign the account out everywhere (CLI only)."""
    if len(password) < 8:
        raise ValidationError("Use at least 8 characters.")
    user = _require_user(session, email)
    user.password_hash = hash_password(password)
    session.execute(delete(AuthSession).where(AuthSession.user_id == user.id))


def adopt_data(session: Session, email: str) -> tuple[int, int]:
    """Give an account everything created before accounts were turned on (CLI only)."""
    user = _require_user(session, email)
    counts = [
        session.execute(update(m).where(m.owner_id.is_(None)).values(owner_id=user.id)).rowcount
        for m in (Project, Video)
    ]
    return counts[0], counts[1]


def _require_user(session: Session, email: str) -> User:
    user = _find_user(session, email.strip().lower())
    if user is None:
        raise NotFoundError(f"No account uses {email}")
    return user


# --- Sessions ----------------------------------------------------------
def start_session(session: Session, user: User) -> tuple[str, str]:
    """Return a new (token, media token) pair for ``user``."""
    now = utcnow_naive()
    session.execute(delete(AuthSession).where(AuthSession.expires_at < now))
    token, media_token = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    session.add(AuthSession(
        user_id=user.id, token_hash=_hash_token(token), media_token_hash=_hash_token(media_token),
        expires_at=now + timedelta(days=get_settings().session_days),
    ))
    return token, media_token


def end_session(session: Session, token: str) -> None:
    session.execute(delete(AuthSession).where(AuthSession.token_hash == _hash_token(token)))


def user_for_token(session: Session, token: str, *, media: bool = False) -> User | None:
    column = AuthSession.media_token_hash if media else AuthSession.token_hash
    return session.scalar(
        select(User).join(AuthSession, AuthSession.user_id == User.id)
        .where(column == _hash_token(token), AuthSession.expires_at > utcnow_naive())
    )
