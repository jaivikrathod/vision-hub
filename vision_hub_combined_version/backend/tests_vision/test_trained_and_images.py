"""What the merge added on top of vision-hub: still images as media, trained
project models as analysis plugins, and per-project model versions.

Trained models run against a fake YOLO (no weights, no torch work), so the
plugin's plumbing (classes, tracking, summaries, colours) is tested exactly.
"""

from __future__ import annotations

import time
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from app.vision import data_types as dt
from app.vision.exceptions import PipelineError
from app.vision.model_registry import registry
from app.vision.pipeline_planner import plan_pipeline
from tests_vision.test_api import upload, wait_for


# --------------------------------------------------------------- fake YOLO
class _Array:
    def __init__(self, values) -> None:
        self._values = np.asarray(values, dtype=np.float32)

    def cpu(self) -> _Array:
        return self

    def numpy(self) -> np.ndarray:
        return self._values


class FakeYolo:
    """Finds one 'kit' at a box that slides right by 10 px per frame."""

    names = {0: "kit", 1: "lid"}

    def __init__(self) -> None:
        self.calls = 0

    def predict(self, image, **kwargs):
        x = 20 + 10 * self.calls
        self.calls += 1
        boxes = _Boxes(xyxy=[[x, 40, x + 60, 140]], conf=[0.9], cls=[0])
        return [SimpleNamespace(boxes=boxes, masks=None, probs=None)]


class _Boxes:
    def __init__(self, xyxy, conf, cls) -> None:
        self.xyxy, self.conf, self.cls = _Array(xyxy), _Array(conf), _Array(cls)

    def __len__(self) -> int:
        return len(self.conf.numpy())


# ------------------------------------------------------------------ helpers
@pytest.fixture(scope="module")
def trained_run(test_data_root):
    """A project with two classes and one finished training run (dummy weights)."""
    from app.database import session_scope
    from app.models import ClassLabel, Project, TrainingRun

    weights = test_data_root / "fake_best.pt"
    weights.write_bytes(b"not really a checkpoint")
    with session_scope() as db:
        project = Project(name="Bottles", slug="bottles", task="detect")
        db.add(project)
        db.flush()
        db.add_all([
            ClassLabel(project_id=project.id, name="kit", class_index=0, color="#00aaff"),
            ClassLabel(project_id=project.id, name="lid", class_index=1, color="#ff00aa"),
        ])
        run = TrainingRun(
            project_id=project.id, run_id="run_test_1", version=1, status="completed", imgsz=320,
            best_weights_path=str(weights), config={"task": "detect"}, metrics={"map50": 0.91},
        )
        db.add(run)
        db.flush()
        run_pk = run.id
    registry.refresh_dynamic(force=True)
    return f"trained-{run_pk}"


def _png(path: Path, size=(320, 240)) -> Path:
    image = np.full((size[1], size[0], 3), 90, dtype=np.uint8)
    cv2.rectangle(image, (60, 60), (160, 180), (240, 240, 240), -1)
    cv2.imwrite(str(path), image)
    return path


# -------------------------------------------------------------------- tests
def test_shared_list_types_are_concatenated_not_replaced():
    merged: dict = {}
    dt.merge_frame_data(merged, {dt.OBJECTS: [{"model": "a"}], dt.PERSON_DETECTIONS: [1]})
    dt.merge_frame_data(merged, {dt.OBJECTS: [{"model": "b"}], dt.PERSON_DETECTIONS: [2]})
    assert [o["model"] for o in merged[dt.OBJECTS]] == ["a", "b"]
    assert merged[dt.PERSON_DETECTIONS] == [2]  # vision-hub's last-writer-wins is unchanged


def test_planner_rejects_video_only_models_for_images():
    with pytest.raises(PipelineError, match="cannot run on an image"):
        plan_pipeline(["human_tracking"], media_kind="image")
    # Pose estimation works on a single frame.
    assert plan_pipeline(["human_pose"], media_kind="image").model_ids == ["human_pose"]


def test_trained_run_is_published_as_a_model(client, trained_run):
    models = client.get("/api/vision-models").json()
    assert models[0]["model_id"] == trained_run, "trained models are listed first"
    model = models[0]
    assert model["source"] == "trained" and model["task"] == "detect"
    assert model["name"] == "Bottles · v1"
    assert model["labels"] == ["kit", "lid"]
    assert model["input_types"] == ["image", "video"]
    assert model["status"] == "available"
    detail = client.get(f"/api/vision-models/{trained_run}").json()
    assert detail["default_config"]["image_size"] == 320, "defaults to the size it was trained at"
    assert detail["config_schema"]["properties"]["weights"]["enum"] == ["best", "last"]


def test_trained_model_tracks_objects_through_a_video(trained_run, tmp_root, monkeypatch, sample_video):
    from app.vision.base_model import VideoInfo
    from app.vision.model_executor import JobOptions, ModelExecutor
    from app.vision.model_manager import ModelManager
    from app.vision.result_store import JobResultStore

    cls = registry.get_class(trained_run)
    fake = FakeYolo()
    monkeypatch.setattr(cls, "_model", lambda self, kind: fake)
    pipeline = plan_pipeline([trained_run], media_kind="video")
    store = JobResultStore(tmp_root / "trained-results", 10.0)
    result = ModelExecutor(9001, sample_video, pipeline, JobOptions(render_video=False),
                           ModelManager(), store, "cpu").run()

    assert result.runs[trained_run].status == "completed"
    summary = result.outputs_of_type(dt.OBJECT_SUMMARIES)[trained_run]
    assert summary["counts"] == {"kit": result.frames_processed}
    assert summary["unique_counts"] == {"kit": 1}, "one sliding object is one track"
    first = next(store.iter_merged([trained_run]))[2][dt.OBJECTS][0]
    assert first["label"] == "kit" and first["model"] == trained_run
    assert first["color"] == "#00aaff", "overlays use the project's class colour"
    assert first["track"] == summary["tracks"][0]["track_id"]
    assert isinstance(result.video, VideoInfo) and not result.video.is_image


@pytest.fixture()
def own_worker(client):
    """A worker of this test's own: test_api pauses the shared one for good."""
    import threading

    from app.workers.analysis_worker import AnalysisWorker

    w = AnalysisWorker()
    t = threading.Thread(target=w.run_forever, daemon=True)
    t.start()
    yield w
    w.stop()
    t.join(10)


def test_image_upload_and_analysis_end_to_end(client, own_worker, trained_run, tmp_root, monkeypatch):
    cls = registry.get_class(trained_run)
    monkeypatch.setattr(cls, "_model", lambda self, kind: FakeYolo())

    r = upload(client, _png(tmp_root / "still.png"))
    assert r.status_code == 201, r.text
    media = wait_for(lambda: client.get(f"/api/media/{r.json()['id']}").json(),
                     lambda m: m["status"] in ("ready", "failed"))
    assert media["kind"] == "image" and media["status"] == "ready"
    assert (media["width"], media["height"], media["total_frames"]) == (320, 240, 1)
    assert media["has_thumbnail"]

    # Tracking needs time, so it is refused for an image before anything is queued.
    bad = client.post("/api/analysis/plan", json={"video_id": media["id"], "models": ["human_tracking"]})
    assert bad.status_code == 422 and "image" in bad.json()["message"]

    job = client.post("/api/analysis/start", json={"video_id": media["id"], "models": [trained_run]}).json()
    job = wait_for(lambda: client.get(f"/api/analysis/{job['id']}").json(),
                   lambda j: j["status"] in ("completed", "failed", "cancelled"))
    assert job["status"] == "completed", job

    results = client.get(f"/api/analysis/{job['id']}/results").json()
    assert results["media_kind"] == "image"
    assert results["object_models"][0]["counts"] == {"kit": 1}
    assert results["object_models"][0]["unique_counts"] is None, "no tracking on a still image"
    frames = client.get(f"/api/analysis/{job['id']}/frames?start=0&end=1").json()["frames"]
    assert len(frames) == 1 and frames[0]["objects"][0]["label"] == "kit"
    annotated = client.get(f"/api/analysis/{job['id']}/annotated-video")
    assert annotated.status_code == 200 and annotated.headers["content-type"] == "image/jpeg"
    assert annotated.content[:3] == b"\xff\xd8\xff"


def test_runs_created_before_versioning_are_numbered_per_project(test_data_root):
    from sqlalchemy import text

    from app.database import _number_existing_runs, get_engine

    with get_engine().begin() as connection:
        connection.execute(text("UPDATE training_runs SET version = 0"))
        _number_existing_runs(connection)
        versions = connection.execute(
            text("SELECT project_id, version FROM training_runs ORDER BY id")).all()
    by_project: dict[int, list[int]] = {}
    for project_id, version in versions:
        by_project.setdefault(project_id, []).append(version)
    assert all(v == list(range(1, len(v) + 1)) for v in by_project.values())


def test_a_new_training_run_disappears_from_the_catalogue_when_its_weights_go(trained_run, test_data_root):
    (test_data_root / "fake_best.pt").rename(test_data_root / "moved.pt")
    try:
        time.sleep(0.01)
        registry.refresh_dynamic(force=True)
        assert trained_run not in registry.ids()
    finally:
        (test_data_root / "moved.pt").rename(test_data_root / "fake_best.pt")
        registry.refresh_dynamic(force=True)
    assert trained_run in registry.ids()
