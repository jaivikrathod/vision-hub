"""ORM models. Importing this package registers every table on the metadata."""

from app.models.analysis import (
    ActivitySegment,
    AnalysisJob,
    AnalysisJobModel,
    ExecutionStatus,
    FrameStat,
    JobStatus,
    MediaKind,
    ModelBenchmark,
    ModelStatus,
    TrackedObject,
    TrackedPerson,
    Video,
    VideoStatus,
    VisionModel,
)
from app.models.annotation import Annotation
from app.models.base import Base
from app.models.dataset import Dataset
from app.models.image import Image
from app.models.inference import InferenceRun
from app.models.project import ClassLabel, Project
from app.models.training import TrainingRun, TrainingStatus
from app.models.user import AuthSession, User

__all__ = [
    "AuthSession",
    "User",
    "ActivitySegment",
    "AnalysisJob",
    "AnalysisJobModel",
    "ExecutionStatus",
    "FrameStat",
    "JobStatus",
    "MediaKind",
    "ModelBenchmark",
    "ModelStatus",
    "TrackedObject",
    "TrackedPerson",
    "Video",
    "VideoStatus",
    "VisionModel",
    "Annotation",
    "Base",
    "ClassLabel",
    "Dataset",
    "Image",
    "InferenceRun",
    "Project",
    "TrainingRun",
    "TrainingStatus",
]
