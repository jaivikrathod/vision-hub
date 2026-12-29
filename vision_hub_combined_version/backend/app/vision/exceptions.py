"""Errors raised by the analysis hub.

They extend :class:`app.errors.AppError`, so the one exception handler in
``app.main`` turns them into the same clean JSON as every other error.
"""

from __future__ import annotations

from app.errors import AppError, ConflictError, NotFoundError

__all__ = [
    "AppError", "ConflictError", "CorruptedVideoError", "DuplicateVideoError", "EmptyVideoError",
    "FileTooLargeError", "InsufficientDiskSpaceError", "ModelLoadError", "ModelWeightsMissingError",
    "NotFoundError", "PipelineError", "ProcessingCancelled", "ProcessingError",
    "UnsupportedFormatError", "ValidationFailed", "VideoTooLongError",
]


class ValidationFailed(AppError):
    status_code = 422
    code = "validation_failed"


class UnsupportedFormatError(AppError):
    status_code = 415
    code = "unsupported_format"


class CorruptedVideoError(AppError):
    status_code = 422
    code = "corrupted_media"


class EmptyVideoError(AppError):
    status_code = 422
    code = "empty_media"


class FileTooLargeError(AppError):
    status_code = 413
    code = "file_too_large"


class InsufficientDiskSpaceError(AppError):
    status_code = 507
    code = "insufficient_disk_space"


class DuplicateVideoError(AppError):
    status_code = 409
    code = "duplicate_media"


class VideoTooLongError(AppError):
    status_code = 422
    code = "video_too_long"


class ModelWeightsMissingError(AppError):
    status_code = 500
    code = "model_weights_missing"


class ModelLoadError(AppError):
    status_code = 500
    code = "model_load_error"


class PipelineError(AppError):
    """The selected models cannot be combined into a valid pipeline."""

    status_code = 422
    code = "invalid_pipeline"


class ProcessingError(AppError):
    status_code = 500
    code = "processing_error"


class ProcessingCancelled(Exception):
    """Raised inside the processing loop when the user cancels the job."""
