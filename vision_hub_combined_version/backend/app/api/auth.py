"""Sign-up, sign-in and the dependency that protects every other router."""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.errors import AuthError
from app.models import User
from app.ownership import scope_session
from app.services import auth_service

router = APIRouter(prefix="/api/auth", tags=["auth"])

#: Files the browser loads by URL (<img>, <video>, download links). Only these accept
#: ``?media_token=``, so a leaked link cannot be used to change anything.
_MEDIA_PATHS = re.compile(
    r"/api/(images/\d+/(file|thumbnail)|media/\d+/(stream|thumbnail|download)"
    r"|analysis/\d+/(annotated-video|results)|datasets/\d+/export"
    r"|projects/\d+/export/(coco|package)|training/[^/]+/artifacts/[^/]+"
    r"|inference/[^/]+/image)"
)


def _bearer(request: Request) -> str:
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    return token.strip() if scheme.lower() == "bearer" else ""


def require_user(request: Request, db: Session = Depends(get_db)) -> User | None:
    """Identify the caller and limit this request's database session to their data."""
    if not get_settings().auth_enabled:
        return None
    user = None
    if token := _bearer(request):
        user = auth_service.user_for_token(db, token)
    elif request.method in {"GET", "HEAD"} and _MEDIA_PATHS.fullmatch(request.url.path):
        if media_token := request.query_params.get("media_token"):
            user = auth_service.user_for_token(db, media_token, media=True)
    if user is None:
        raise AuthError("Please sign in.")
    scope_session(db, user.id)
    return user


class AuthStatus(BaseModel):
    enabled: bool
    signup_allowed: bool
    code_required: bool


class SignInRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


class SignUpRequest(SignInRequest):
    password: str = Field(min_length=8, max_length=200)
    code: str = Field(default="", max_length=200)


class SessionOut(BaseModel):
    email: str
    token: str
    media_token: str


def _session_out(db: Session, user: User) -> SessionOut:
    token, media_token = auth_service.start_session(db, user)
    # Commit now: the browser uses the token as soon as it has the response.
    db.commit()
    return SessionOut(email=user.email, token=token, media_token=media_token)


def _require_enabled() -> None:
    if not get_settings().auth_enabled:
        raise AuthError("Accounts are not used on this installation.")


@router.get("/status", response_model=AuthStatus)
def auth_status() -> AuthStatus:
    settings = get_settings()
    return AuthStatus(enabled=settings.auth_enabled, signup_allowed=settings.allow_signup,
                      code_required=bool(settings.signup_code))


@router.post("/signup", response_model=SessionOut, status_code=status.HTTP_201_CREATED,
             dependencies=[Depends(_require_enabled)])
def sign_up(payload: SignUpRequest, db: Session = Depends(get_db)) -> SessionOut:
    return _session_out(db, auth_service.sign_up(db, payload.email, payload.password, payload.code))


@router.post("/signin", response_model=SessionOut, dependencies=[Depends(_require_enabled)])
def sign_in(payload: SignInRequest, db: Session = Depends(get_db)) -> SessionOut:
    return _session_out(db, auth_service.sign_in(db, payload.email, payload.password))


@router.post("/signout", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def sign_out(request: Request, db: Session = Depends(get_db)) -> None:
    if token := _bearer(request):
        auth_service.end_session(db, token)
