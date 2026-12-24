"""Analysis-hub tests: isolated data root, fake plugins, generated videos.

These live apart from ``tests/`` because they share one API client and one
background worker for the whole session, while the annotation tests reset the
database before every test.


Tests never download weights. Model plumbing is exercised with fake plugins
(``tests/fakes.py``); tests needing real weights are marked ``real_weights`` and
skipped when the weights are not already present.
"""

import os
import sys
import tempfile
import threading
from pathlib import Path

import cv2
import numpy as np
import pytest

BACKEND = Path(__file__).resolve().parents[1]
_TMP = Path(tempfile.mkdtemp(prefix="vision-hub-tests-"))
_ENV = {
    "DATA_ROOT": str(_TMP / "data"),
    "DATABASE_PATH": str(_TMP / "test.db"),
    # Reuse real pretrained weights if present (read-only) for the real_weights tests.
    "PRETRAINED_WEIGHTS_DIR": str(BACKEND.parent / "data" / "weights"),
    "SMART_SELECT_PRELOAD": "false",
    "SMART_SELECT_ALLOW_DOWNLOAD": "false",
    "LOG_LEVEL": "WARNING",
    "ALLOW_MODEL_DOWNLOAD": "false",
    "MIN_FREE_DISK_MB": "1",
    "KEEP_AUDIO": "false",
    "WORKER_POLL_SECONDS": "0.2",
    "TORCH_THREADS": "2",
}
os.environ.update(_ENV)
sys.path.insert(0, str(BACKEND))


def _use_test_data_root() -> None:
    """(Re)point settings and the database at this suite's data root."""
    os.environ.update(_ENV)
    from app import database
    from app.config import get_settings

    get_settings.cache_clear()
    settings = get_settings()
    settings.ensure_directories()
    database._engine = None
    database._SessionFactory = None
    database.init_db(settings.db_path)


_use_test_data_root()


def make_video(path: Path, frames: int = 45, size=(320, 240), fps: float = 15.0) -> Path:
    """A small synthetic video (mp4v codec, so scanning has to create an H.264 playback copy)."""
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), fps, size)
    for i in range(frames):
        frame = np.full((size[1], size[0], 3), 40, dtype=np.uint8)
        cv2.rectangle(frame, (20 + i * 3, 60), (60 + i * 3, 200), (200, 200, 200), -1)
        writer.write(frame)
    writer.release()
    return path


@pytest.fixture(scope="session")
def tmp_root() -> Path:
    return _TMP


@pytest.fixture(scope="session")
def sample_video(tmp_root) -> Path:
    return make_video(tmp_root / "sample.mp4")


@pytest.fixture(scope="session", autouse=True)
def test_data_root():
    # The annotation suite may have run first in this process and left settings
    # pointing at one of its per-test roots.
    _use_test_data_root()
    yield _TMP


@pytest.fixture(scope="session", autouse=True)
def fake_plugins(test_data_root):
    from app.vision.model_registry import registry
    from tests_vision.fakes import FAKES

    registry.discover()
    for cls in FAKES:
        registry.register(cls)
    yield
    for cls in FAKES:
        registry.unregister(cls.spec.model_id)


@pytest.fixture(scope="session")
def client(fake_plugins):
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="session")
def worker(client):
    """The analysis worker, running in a background thread for API tests."""
    from app.workers.analysis_worker import AnalysisWorker

    w = AnalysisWorker()
    t = threading.Thread(target=w.run_forever, daemon=True)
    t.start()
    yield w
    w.stop()
    t.join(10)
