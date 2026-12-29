"""File-safety helpers for the analysis hub: extension/content validation and path confinement.

Stored paths are relative to ``DATA_ROOT`` so the database survives moving the
data directory.
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path

from app.config import ANALYSIS_IMAGE_EXTENSIONS, settings
from app.vision.exceptions import AppError, UnsupportedFormatError

# Container signatures ("magic bytes").
_EBML_MAGIC = b"\x1a\x45\xdf\xa3"  # Matroska / WebM
_RIFF_MAGIC = b"RIFF"


_IMAGE_SIGNATURES: dict[str, tuple[bytes, ...]] = {
    "jpeg": (b"\xff\xd8\xff",),
    "png": (b"\x89PNG\r\n\x1a\n",),
    "bmp": (b"BM",),
    "tiff": (b"II*\x00", b"MM\x00*"),
}
_IMAGE_COMPATIBLE = {
    ".jpg": {"jpeg"}, ".jpeg": {"jpeg"}, ".png": {"png"}, ".bmp": {"bmp"},
    ".webp": {"webp"}, ".tif": {"tiff"}, ".tiff": {"tiff"},
}


def is_image_extension(ext: str) -> bool:
    return ext.lower() in ANALYSIS_IMAGE_EXTENSIONS


def sniff_image(header: bytes) -> str | None:
    """Identify an image format from its first bytes."""
    if len(header) >= 12 and header[:4] == _RIFF_MAGIC and header[8:12] == b"WEBP":
        return "webp"
    for kind, signatures in _IMAGE_SIGNATURES.items():
        if any(header.startswith(sig) for sig in signatures):
            return kind
    return None


def normalize_extension(filename: str) -> str:
    return Path(filename or "").suffix.lower()


def validate_extension(filename: str) -> str:
    ext = normalize_extension(filename)
    if ext not in settings.allowed_extensions:
        allowed = ", ".join(e.lstrip(".").upper() for e in settings.allowed_extensions)
        raise UnsupportedFormatError(
            f"Unsupported file type '{ext or 'none'}'. Supported formats: {allowed}."
        )
    return ext


def sniff_container(header: bytes) -> str | None:
    """Identify the video container from the first bytes of a file."""
    if len(header) >= 12 and header[4:8] == b"ftyp":
        brand = header[8:12]
        return "mov" if brand == b"qt  " else "mp4"
    if len(header) >= 12 and header[:4] == _RIFF_MAGIC and header[8:12] == b"AVI ":
        return "avi"
    if header[:4] == _EBML_MAGIC:
        return "mkv"
    # Some QuickTime files start with other atoms (moov/mdat/wide/free).
    if len(header) >= 8 and header[4:8] in (b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"):
        return "mov"
    return None


_COMPATIBLE = {
    ".mp4": {"mp4", "mov"},
    ".mov": {"mov", "mp4"},
    ".avi": {"avi"},
    ".mkv": {"mkv"},
}


def validate_content(ext: str, header: bytes) -> None:
    """Ensure the file content really is the image or video its extension claims."""
    if is_image_extension(ext):
        image_kind = sniff_image(header)
        if image_kind is None:
            raise UnsupportedFormatError("The file content is not a recognised image.")
        if image_kind not in _IMAGE_COMPATIBLE.get(ext, set()):
            raise UnsupportedFormatError(
                f"File extension '{ext}' does not match its content (detected {image_kind.upper()})."
            )
        return
    kind = sniff_container(header)
    if kind is None:
        raise UnsupportedFormatError("The file content is not a recognised video container.")
    if kind not in _COMPATIBLE.get(ext, set()):
        raise UnsupportedFormatError(
            f"File extension '{ext}' does not match its content (detected {kind.upper()})."
        )


def generate_stored_filename(ext: str) -> str:
    return f"{uuid.uuid4().hex}{ext}"


_SAFE_DISPLAY = re.compile(r"[^A-Za-z0-9._ -]+")


def sanitize_display_name(filename: str, max_len: int = 200) -> str:
    """Name safe to show and to use in Content-Disposition headers."""
    name = Path(filename or "media").name
    name = _SAFE_DISPLAY.sub("_", name).strip(" .") or "media"
    return name[:max_len]


def to_relative(path: Path) -> str:
    """Store paths relative to DATA_ROOT so the database is portable."""
    try:
        return str(path.resolve().relative_to(settings.data_root.resolve()))
    except ValueError:
        return str(path.resolve())


def resolve_managed_path(stored: str | None) -> Path:
    """Resolve a stored path and refuse anything outside managed directories."""
    if not stored:
        raise AppError("File is not available.")
    path = Path(stored)
    if not path.is_absolute():
        path = settings.data_root / path
    path = path.resolve()
    if not any(path.is_relative_to(d.resolve()) for d in settings.managed_dirs):
        raise AppError("Access to this file is not allowed.")
    return path
