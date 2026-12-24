"""Trained project models as analysis plugins.

Every training run that left a weights file behind becomes its own analysis
model, ``trained-<run pk>``, so a model trained on the Training page can be run
on uploaded images and videos straight away. Unlike the built-in plugins these
are *dynamic*: :func:`discover_trained_models` builds one plugin class per run
from the database, and the registry refreshes them whenever the catalogue is
read (see :meth:`app.vision.model_registry.ModelRegistry.refresh_dynamic`).

Outputs use the generic ``objects`` / ``frame_labels`` data types. Each item
names the model it came from, so several trained models can run in one job.
"""

from __future__ import annotations

import hashlib
import logging
import math
from collections import Counter
from pathlib import Path
from typing import Any, ClassVar, Literal

import numpy as np
from pydantic import BaseModel, Field, create_model

from app.vision import data_types as dt
from app.vision.base_model import BaseVisionModel, FrameData, JobContext, ModelSpec
from app.vision.exceptions import ModelLoadError, ModelWeightsMissingError

logger = logging.getLogger(__name__)

MODEL_ID_PREFIX = "trained-"
#: Outline points kept per object; enough for a faithful overlay, small on disk.
MAX_POLYGON_POINTS = 120


def model_id_for(run_pk: int) -> str:
    return f"{MODEL_ID_PREFIX}{run_pk}"


def run_pk_from_model_id(model_id: str) -> int | None:
    if not model_id.startswith(MODEL_ID_PREFIX):
        return None
    tail = model_id[len(MODEL_ID_PREFIX):]
    return int(tail) if tail.isdigit() else None


# ----------------------------------------------------------------- settings
class _DetectConfigBase(BaseModel):
    confidence: float = Field(0.25, ge=0.01, le=0.99, description="Minimum confidence for an object")
    overlap_threshold: float = Field(
        0.45, ge=0.05, le=0.95,
        description="Boxes overlapping more than this are merged (non-maximum suppression IoU)")
    weights: Literal["best", "last"] = Field(
        "best", description="'best' is the epoch with the best validation score; 'last' the final epoch")
    only_classes: list[str] = Field(
        default_factory=list, description="Keep only these classes (empty keeps every class)")
    track_objects: bool = Field(
        True, description="Videos: follow each object across frames with ByteTrack and count unique objects")
    track_buffer_seconds: float = Field(
        1.0, ge=0.1, le=10, description="How long a lost object is remembered (handles short occlusions)")
    min_track_seconds: float = Field(
        0.3, ge=0, le=10, description="Tracks visible for less than this are not counted")


class _ClassifyConfigBase(BaseModel):
    weights: Literal["best", "last"] = Field(
        "best", description="'best' is the epoch with the best validation score; 'last' the final epoch")
    top_k: int = Field(3, ge=1, le=10, description="How many runner-up classes to keep per frame")
    min_confidence: float = Field(
        0.0, ge=0, le=0.99, description="Frames whose top class scores below this are labelled 'uncertain'")


def _config_class(run_pk: int, task: str, imgsz: int) -> type[BaseModel]:
    """A settings schema whose image-size default is the size the run trained at."""
    base = _ClassifyConfigBase if task == "classify" else _DetectConfigBase
    return create_model(
        f"TrainedModel{run_pk}Config",
        __base__=base,
        image_size=(int, Field(imgsz, ge=64, le=2048, multiple_of=32,
                               description=f"Inference resolution; the model was trained at {imgsz} px")),
    )


# ------------------------------------------------------------------- plugin
class TrainedModelPlugin(BaseVisionModel):
    """Base class; :func:`build_plugin` subclasses it once per training run."""

    spec: ClassVar[ModelSpec]
    run_pk: ClassVar[int]
    task: ClassVar[str]
    weight_paths: ClassVar[dict[str, str]]
    #: Project class colour by class index, so overlays match the annotation canvas.
    class_colors: ClassVar[dict[int, str]]

    def __init__(self) -> None:
        super().__init__()
        self._yolo: dict[str, Any] = {}
        self._hashes: dict[str, str] = {}

    def load(self, device: str) -> None:
        from app.vision import weights

        weights.configure_ultralytics()
        super().load(device)

    def unload(self) -> None:
        self._yolo.clear()
        super().unload()

    # --------------------------------------------------------------- weights
    def _weights_path(self, kind: str) -> Path:
        order = ["best", "last"] if kind == "best" else ["last", "best"]
        for candidate in order:
            path = self.weight_paths.get(candidate)
            if path and Path(path).is_file():
                return Path(path)
        raise ModelWeightsMissingError(
            f"The weights of '{self.spec.name}' are no longer on disk. Retrain or restore "
            "the models directory."
        )

    def _model(self, kind: str):
        path = self._weights_path(kind)
        key = str(path)
        if key not in self._yolo:
            try:
                from ultralytics import YOLO

                self._yolo[key] = YOLO(key, task=self.task)
            except Exception as exc:
                raise ModelLoadError(f"Failed to load {path.name}: {exc}") from exc
        return self._yolo[key]

    def weight_hashes(self, config: Any) -> dict[str, str]:
        try:
            path = self._weights_path(config.weights)
        except ModelWeightsMissingError:
            return {}
        key = str(path)
        if key not in self._hashes:
            digest = hashlib.sha256()
            with path.open("rb") as fh:
                for chunk in iter(lambda: fh.read(1 << 20), b""):
                    digest.update(chunk)
            self._hashes[key] = digest.hexdigest()
        return {f"{self.spec.version}/{path.name}": self._hashes[key]}

    @classmethod
    def relative_cost(cls, config: Any) -> float:
        default = cls.spec.config_schema().image_size  # type: ignore[attr-defined]
        return (config.image_size / max(1, default)) ** 2

    # ------------------------------------------------------------------ job
    def start_job(self, ctx: JobContext) -> None:
        cfg = ctx.config
        model = self._model(cfg.weights)
        ctx.state["model"] = model
        ctx.state["names"] = {int(k): str(v) for k, v in (model.names or {}).items()}
        ctx.state["counts"] = Counter()
        ctx.state["frames"] = 0
        if self.task == "classify":
            ctx.state["label_frames"] = Counter()
            return
        wanted = {c.strip().lower() for c in cfg.only_classes if c.strip()}
        ctx.state["keep"] = (
            {i for i, n in ctx.state["names"].items() if n.lower() in wanted} if wanted else None
        )
        ctx.state["tracker"] = None
        ctx.state["tracks"] = {}
        if cfg.track_objects and not ctx.video.is_image:
            from app.vision.plugins.human_tracking.bytetrack_adapter import ByteTrackAdapter, TrackerSettings

            ctx.state["tracker"] = ByteTrackAdapter(TrackerSettings(
                new_track_thresh=max(0.05, cfg.confidence),
                track_low_thresh=min(0.1, cfg.confidence),
                track_high_thresh=max(0.1, cfg.confidence),
                track_buffer_frames=math.ceil(cfg.track_buffer_seconds * ctx.video.processed_fps),
            ))

    def process_frame(self, frame: FrameData, ctx: JobContext, upstream: dict[str, Any]) -> dict[str, Any]:
        ctx.state["frames"] += 1
        if self.task == "classify":
            return self._classify(frame, ctx)
        return self._detect(frame, ctx)

    def _classify(self, frame: FrameData, ctx: JobContext) -> dict[str, Any]:
        cfg = ctx.config
        results = ctx.state["model"].predict(frame.image, imgsz=cfg.image_size, device=self.device, verbose=False)
        if not results or results[0].probs is None:
            return {dt.FRAME_LABELS: []}
        probs = results[0].probs.data.cpu().numpy()
        order = np.argsort(-probs)[: cfg.top_k]
        names = ctx.state["names"]
        top = [{"label": names.get(int(i), str(int(i))), "conf": round(float(probs[i]), 4)} for i in order]
        best = top[0]
        label = best["label"] if best["conf"] >= cfg.min_confidence else "uncertain"
        ctx.state["counts"][label] += 1
        ctx.state["label_frames"][label] += 1
        return {dt.FRAME_LABELS: [{"model": self.spec.model_id, "label": label, "conf": best["conf"], "top": top}]}

    def _detect(self, frame: FrameData, ctx: JobContext) -> dict[str, Any]:
        cfg = ctx.config
        keep = ctx.state["keep"]
        results = ctx.state["model"].predict(
            frame.image, conf=cfg.confidence, iou=cfg.overlap_threshold, imgsz=cfg.image_size,
            device=self.device, verbose=False, classes=sorted(keep) if keep else None,
        )
        objects: list[dict[str, Any]] = []
        if results and results[0].boxes is not None and len(results[0].boxes):
            r = results[0]
            xyxy = r.boxes.xyxy.cpu().numpy()
            conf = r.boxes.conf.cpu().numpy()
            cls = r.boxes.cls.cpu().numpy().astype(int)
            outlines = r.masks.xy if (self.task == "segment" and r.masks is not None) else None
            names = ctx.state["names"]
            for i in range(len(xyxy)):
                item: dict[str, Any] = {
                    "model": self.spec.model_id,
                    "cls": int(cls[i]),
                    "label": names.get(int(cls[i]), str(int(cls[i]))),
                    "box": [round(float(v), 1) for v in xyxy[i]],
                    "conf": round(float(conf[i]), 4),
                    "color": self.class_colors.get(int(cls[i])),
                }
                if outlines is not None and i < len(outlines):
                    polygon = _simplify(outlines[i])
                    if polygon:
                        item["polygon"] = polygon
                objects.append(item)
        tracker = ctx.state["tracker"]
        if tracker is not None:
            # Called on every processed frame, even without objects, so lost tracks age correctly.
            pairs = tracker.update([o["box"] for o in objects], [o["conf"] for o in objects])
            for det_idx, tid in pairs:
                o = objects[det_idx]
                o["track"] = tid
                st = ctx.state["tracks"].get(tid)
                if st is None:
                    st = ctx.state["tracks"][tid] = {"first": frame.timestamp, "frames": 0, "conf": 0.0,
                                                     "labels": Counter()}
                st["last"] = frame.timestamp
                st["frames"] += 1
                st["conf"] += o["conf"]
                st["labels"][o["label"]] += 1
        for o in objects:
            ctx.state["counts"][o["label"]] += 1
        return {dt.OBJECTS: objects}

    def finish(self, ctx: JobContext) -> dict[str, Any]:
        summary: dict[str, Any] = {
            "model": self.spec.model_id, "task": self.task, "counts": dict(ctx.state["counts"]),
            "frames": ctx.state["frames"], "tracks": None, "unique_counts": None, "label_seconds": None,
        }
        if self.task == "classify":
            fps = ctx.video.processed_fps or 1.0
            if not ctx.video.is_image:
                summary["label_seconds"] = {k: round(v / fps, 2) for k, v in ctx.state["label_frames"].items()}
            return {dt.OBJECT_SUMMARIES: summary}
        if ctx.state["tracker"] is not None:
            tracks = []
            for tid, st in sorted(ctx.state["tracks"].items()):
                if st["frames"] / ctx.video.processed_fps < ctx.config.min_track_seconds:
                    continue
                tracks.append({
                    "track_id": tid, "label": st["labels"].most_common(1)[0][0],
                    "first_seen": st["first"], "last_seen": st["last"], "frame_count": st["frames"],
                    "avg_confidence": round(st["conf"] / st["frames"], 4),
                })
            summary["tracks"] = tracks
            summary["unique_counts"] = dict(Counter(t["label"] for t in tracks))
        return {dt.OBJECT_SUMMARIES: summary}


def _simplify(points: np.ndarray) -> list[list[float]] | None:
    """Reduce a mask outline to at most ``MAX_POLYGON_POINTS`` vertices."""
    import cv2

    pts = np.asarray(points, dtype=np.float32).reshape(-1, 2)
    if len(pts) < 3:
        return None
    epsilon = 1.0
    approx = pts
    while len(approx) > MAX_POLYGON_POINTS:
        approx = cv2.approxPolyDP(pts.reshape(-1, 1, 2), epsilon, True).reshape(-1, 2)
        epsilon *= 1.6
    return [[round(float(x), 1), round(float(y), 1)] for x, y in approx]


# ---------------------------------------------------------------- discovery
_TASK_OUTPUTS = {
    "detect": [dt.OBJECTS, dt.OBJECT_SUMMARIES],
    "segment": [dt.OBJECTS, dt.OBJECT_SUMMARIES],
    "classify": [dt.FRAME_LABELS, dt.OBJECT_SUMMARIES],
}
_TASK_CATEGORY = {"detect": "trained · detection", "segment": "trained · segmentation",
                  "classify": "trained · classification"}


def build_plugin(*, run_pk: int, run_id: str, version: int, project_name: str, project_id: int,
                 task: str, imgsz: int, weight_paths: dict[str, str], class_names: list[str],
                 class_colors: dict[int, str], metrics: dict[str, Any], dataset_version: int | None,
                 status: str) -> type[TrainedModelPlugin]:
    """One plugin class for one training run."""
    metric_bits = []
    for key, label in (("map50", "mAP50"), ("map50_95", "mAP50-95"), ("top1", "top-1")):
        if isinstance(metrics.get(key), int | float):
            metric_bits.append(f"{label} {metrics[key]:.3f}")
    data_bit = f" on dataset v{dataset_version}" if dataset_version else ""
    spec = ModelSpec(
        model_id=model_id_for(run_pk),
        name=f"{project_name} · v{version}",
        category=_TASK_CATEGORY.get(task, "trained"),
        version=run_id,
        description=(
            f"Your {task} model trained in project '{project_name}'{data_bit} (run {run_id}, "
            f"{'stopped early' if status == 'stopped' else 'completed'})."
            + (f" Validation: {', '.join(metric_bits)}." if metric_bits else "")
        ),
        license="Your own model (trained locally from your data)",
        kind="frame",
        requires=[],
        produces=_TASK_OUTPUTS.get(task, [dt.OBJECTS, dt.OBJECT_SUMMARIES]),
        weights=[],
        config_schema=_config_class(run_pk, task, imgsz),
        neural=True,
        priority=-10,
        default_seconds_per_frame=0.03 if task == "classify" else 0.08,
        cost_hint="Measured on your machine after the first run",
        input_types=["image", "video"],
        labels=class_names,
        method=f"Ultralytics YOLO ({task}) fine-tuned on this project's annotations",
        limitations=[
            "Only recognises the classes it was trained on.",
            "Accuracy on new footage depends on how similar it is to the training images.",
        ] + (["Tracking IDs are temporary and reset when an object leaves the frame for long."]
             if task != "classify" else []),
    )
    attrs = {
        "spec": spec, "run_pk": run_pk, "task": task, "weight_paths": weight_paths,
        "class_colors": class_colors, "project_id": project_id,
    }
    return type(f"TrainedModel{run_pk}", (TrainedModelPlugin,), attrs)


def discover_trained_models() -> list[type[TrainedModelPlugin]]:
    """Build a plugin for every training run with a usable weights file."""
    from sqlalchemy import select

    from app.database import session_scope
    from app.models import ClassLabel, Project, TrainingRun

    plugins: list[type[TrainedModelPlugin]] = []
    with session_scope() as db:
        runs = db.scalars(
            select(TrainingRun).where(TrainingRun.status.in_(["completed", "stopped"]))
            .order_by(TrainingRun.id)
        ).all()
        for run in runs:
            paths = {k: p for k, p in (("best", run.best_weights_path), ("last", run.last_weights_path))
                     if p and Path(p).is_file()}
            if not paths:
                continue
            project = db.get(Project, run.project_id)
            if project is None:
                continue
            classes = db.scalars(select(ClassLabel).where(ClassLabel.project_id == project.id)
                                 .order_by(ClassLabel.class_index)).all()
            task = str((run.config or {}).get("task") or project.task or "detect")
            plugins.append(build_plugin(
                run_pk=run.id, run_id=run.run_id, version=run.version or run.id,
                project_name=project.name, project_id=project.id, task=task, imgsz=run.imgsz or 640,
                weight_paths=paths, class_names=[c.name for c in classes],
                class_colors={c.class_index: c.color for c in classes}, metrics=run.metrics or {},
                dataset_version=run.dataset.version if run.dataset else None, status=run.status,
            ))
    return plugins


#: Picked up by the registry; there is no static ``PLUGIN`` in this package.
DYNAMIC_SOURCE = discover_trained_models
