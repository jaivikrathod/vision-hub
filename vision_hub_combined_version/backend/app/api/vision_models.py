"""Analysis model library: built-in plugins plus every trained project model."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas.analysis import ModelConfigOut, ModelDetailOut, ModelOut
from app.services.analysis import model_service

router = APIRouter(prefix="/api/vision-models", tags=["vision-models"])


@router.get("", response_model=list[ModelOut])
def list_models(category: str | None = Query(None), project_id: int | None = Query(None),
                db: Session = Depends(get_db)):
    return model_service.list_models(db, category, project_id)


@router.get("/{model_id}", response_model=ModelDetailOut)
def get_model(model_id: str, db: Session = Depends(get_db)):
    return model_service.get_model(db, model_id)


@router.get("/{model_id}/configuration", response_model=ModelConfigOut)
def get_configuration(model_id: str, db: Session = Depends(get_db)):
    return model_service.get_configuration(db, model_id)
