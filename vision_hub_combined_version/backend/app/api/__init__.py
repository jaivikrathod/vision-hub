"""REST API routers.

Route naming follows ``/api/<resource>``; every request and response body is a
Pydantic model defined in :mod:`app.schemas`.
"""

from fastapi import APIRouter, Depends

from app.api import (
    ai,
    analysis,
    annotations,
    auth,
    datasets,
    hub,
    images,
    inference,
    interchange,
    media,
    projects,
    system,
    training,
    vision_models,
)

api_router = APIRouter()
# Public: signing in, and the health check.
api_router.include_router(auth.router)
api_router.include_router(system.public_router)

# Everything else needs a signed-in user when AUTH_ENABLED is on.
_protected = APIRouter(dependencies=[Depends(auth.require_user)])
_protected.include_router(ai.router)
_protected.include_router(system.router)
# Registered before projects so /api/projects/import/package is not read as
# /api/projects/{project_id}.
_protected.include_router(interchange.router)
_protected.include_router(projects.router)
_protected.include_router(images.router)
_protected.include_router(annotations.router)
_protected.include_router(datasets.router)
_protected.include_router(training.router)
_protected.include_router(inference.router)
# Analysis hub: media library, model library (built-in + trained), jobs and results.
_protected.include_router(media.router)
_protected.include_router(vision_models.router)
_protected.include_router(analysis.router)
_protected.include_router(hub.router)

api_router.include_router(_protected)

__all__ = ["api_router"]
