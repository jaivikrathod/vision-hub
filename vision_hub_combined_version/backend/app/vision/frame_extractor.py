"""Streaming frame extraction with sampling, timestamps and downscaling.

Frames are decoded one at a time (the video is never loaded into RAM).
``FrameExtractor`` yields every decoded frame and marks which ones are sampled
(every ``frame_interval``-th), so callers can process sampled frames while
still seeing all frames (e.g. to render a full-length annotated video).

A still image is a one-frame source: it is read through
:func:`app.utils.imaging.open_oriented`, so its EXIF rotation matches the
annotation canvas and training exactly.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from app.vision.exceptions import CorruptedVideoError
from app.vision.storage_paths import is_image_extension

logger = logging.getLogger(__name__)


def processing_size(width: int, height: int, max_height: int) -> tuple[int, int]:
    """Frame size used for inference: downscale (keeping aspect) when taller than ``max_height``."""
    if max_height and height > max_height:
        scale = max_height / height
        w = int(round(width * scale / 2) * 2)
        return max(2, w), max_height - (max_height % 2)
    return width, height


@dataclass
class ExtractedFrame:
    index: int
    timestamp: float
    image: np.ndarray
    sampled: bool


#: Nominal rate for a still image, so "seconds" stay meaningful downstream.
IMAGE_FPS = 1.0


def read_image_bgr(path: Path) -> np.ndarray:
    """Load a still image as BGR pixels, EXIF rotation applied."""
    from app.errors import ImageLoadError
    from app.utils.imaging import open_oriented

    try:
        with open_oriented(path) as img:
            rgb = np.asarray(img.convert("RGB"))
    except (ImageLoadError, OSError, ValueError) as exc:
        raise CorruptedVideoError(f"The image could not be read: {exc}") from exc
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


class _ImageCapture:
    """Stands in for ``cv2.VideoCapture`` so callers can ``release()`` either."""

    def release(self) -> None:
        return None


class FrameExtractor:
    def __init__(self, path: Path, frame_interval: int = 1, max_height: int = 0,
                 fps_hint: float | None = None) -> None:
        self.path = path
        self.frame_interval = max(1, int(frame_interval))
        self.max_height = max_height
        self.fps_hint = fps_hint
        self.frames_read = 0

    @property
    def is_image(self) -> bool:
        return is_image_extension(self.path.suffix)

    def open(self) -> tuple[cv2.VideoCapture, float, int, int, int]:
        if self.is_image:
            image = read_image_bgr(self.path)
            height, width = image.shape[:2]
            return _ImageCapture(), IMAGE_FPS, width, height, 1  # type: ignore[return-value]
        cap = cv2.VideoCapture(str(self.path))
        if not cap.isOpened():
            raise CorruptedVideoError("The video could not be opened for processing.")
        fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
        if not np.isfinite(fps) or fps <= 0 or fps > 1000:
            fps = self.fps_hint or 25.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        return cap, float(fps), width, height, total

    def frames(self) -> Iterator[ExtractedFrame]:
        """Yield frames in order. Timestamps are ``index / fps`` (deterministic and reproducible)."""
        if self.is_image:
            image = read_image_bgr(self.path)
            height, width = image.shape[:2]
            target = processing_size(width, height, self.max_height)
            if (width, height) != target:
                image = cv2.resize(image, target, interpolation=cv2.INTER_AREA)
            self.frames_read = 1
            yield ExtractedFrame(index=0, timestamp=0.0, image=image, sampled=True)
            return
        cap, fps, width, height, total = self.open()
        target = processing_size(width, height, self.max_height) if width and height else None
        index = 0
        try:
            while True:
                ok, frame = cap.read()
                if not ok or frame is None:
                    break
                if target and (frame.shape[1], frame.shape[0]) != target:
                    frame = cv2.resize(frame, target, interpolation=cv2.INTER_AREA)
                self.frames_read += 1
                yield ExtractedFrame(index=index, timestamp=round(index / fps, 4),
                                     image=frame, sampled=index % self.frame_interval == 0)
                index += 1
        finally:
            cap.release()
        if total and index < total * 0.9:
            logger.warning("%s: decoded %d of %d reported frames (stream may be truncated)",
                           self.path.name, index, total)
