"""Keeps each account's data private.

Once :func:`scope_session` marks a session with an owner, every ORM query on it only
sees that owner's rows, so other people's records look as if they do not exist (404).
The rule sits here, not in each endpoint, so that a new endpoint cannot forget it.
Sessions without an owner (local use, workers, the CLI) are not restricted.

A new table that belongs to a user must be added to :func:`_criteria`;
``tests/test_auth.py`` fails when one is missing.
"""

from __future__ import annotations

from sqlalchemy import String, cast, event, literal, or_, select
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from app.models import (
    ActivitySegment,
    AnalysisJob,
    AnalysisJobModel,
    Annotation,
    ClassLabel,
    Dataset,
    FrameStat,
    Image,
    InferenceRun,
    Project,
    TrackedObject,
    TrackedPerson,
    TrainingRun,
    Video,
    VisionModel,
)

_OWNER = "owner_id"
#: Execution option for the few lookups that must see everyone's rows.
ALL_OWNERS = {"all_owners": True}

_BY_PROJECT = (ClassLabel, Dataset, Image, InferenceRun, TrainingRun)
_BY_JOB = (ActivitySegment, AnalysisJobModel, FrameStat, TrackedObject, TrackedPerson)


def scope_session(session: Session, owner_id: int) -> None:
    """Limit ``session`` to the rows of one account."""
    session.info[_OWNER] = owner_id


def owner_of(session: Session) -> int | None:
    return session.info.get(_OWNER)


def _criteria(owner_id: int) -> list:
    # Core tables, so these subqueries are not themselves rewritten.
    projects, images = Project.__table__, Image.__table__
    media, jobs, runs = Video.__table__, AnalysisJob.__table__, TrainingRun.__table__
    own_projects = select(projects.c.id).where(projects.c.owner_id == owner_id)
    own_images = select(images.c.id).where(images.c.project_id.in_(own_projects))
    own_media = select(media.c.id).where(media.c.owner_id == owner_id)
    own_jobs = select(jobs.c.id).where(jobs.c.video_id.in_(own_media))
    own_models = select(literal("trained-") + cast(runs.c.id, String)).where(
        runs.c.project_id.in_(own_projects)
    )
    return [
        with_loader_criteria(Project, Project.owner_id == owner_id),
        with_loader_criteria(Video, Video.owner_id == owner_id),
        with_loader_criteria(Annotation, Annotation.image_id.in_(own_images)),
        with_loader_criteria(AnalysisJob, AnalysisJob.video_id.in_(own_media)),
        *(with_loader_criteria(m, m.project_id.in_(own_projects)) for m in _BY_PROJECT),
        *(with_loader_criteria(m, m.job_id.in_(own_jobs)) for m in _BY_JOB),
        with_loader_criteria(
            VisionModel,
            or_(~VisionModel.model_id.startswith("trained-"), VisionModel.model_id.in_(own_models)),
        ),
    ]


@event.listens_for(Session, "do_orm_execute")
def _only_own_rows(state: ORMExecuteState) -> None:
    owner_id = owner_of(state.session)
    if owner_id is None or state.execution_options.get("all_owners"):
        return
    # Column and relationship loads start from a row that already passed the filter.
    if state.is_column_load or state.is_relationship_load:
        return
    if state.is_select or state.is_update or state.is_delete:
        state.statement = state.statement.options(*_criteria(owner_id))


@event.listens_for(Session, "before_flush")
def _stamp_owner(session: Session, _context, _instances) -> None:
    owner_id = owner_of(session)
    if owner_id is None:
        return
    for item in session.new:
        if isinstance(item, Project | Video):
            item.owner_id = owner_id


def can_use_model(session: Session, model_id: str) -> bool:
    """The model registry is shared, so trained models need their own check."""
    if owner_of(session) is None or not model_id.startswith("trained-"):
        return True
    run_pk = model_id.removeprefix("trained-")
    return run_pk.isdigit() and session.scalar(
        select(TrainingRun.id).where(TrainingRun.id == int(run_pk))
    ) is not None
