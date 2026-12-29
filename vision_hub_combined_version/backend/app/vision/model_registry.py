"""Model registry: discovers plugins and keeps the ``vision_models`` table in sync.

A plugin is a sub-package of ``app.vision.plugins`` that exposes a ``PLUGIN``
attribute (a :class:`BaseVisionModel` subclass). Adding a model therefore means
adding one package; nothing else in the application changes.

A package may instead expose ``DYNAMIC_SOURCE``: a callable returning plugin
classes built at runtime. ``trained_models`` uses it to publish every trained
project model. Dynamic plugins are re-read from their source at most every
``DYNAMIC_REFRESH_SECONDS``, so a model finishes training and appears without
a restart.

Plugin modules must import heavy libraries (torch, ultralytics, transformers)
lazily inside ``load()`` so the API process stays light.
"""

from __future__ import annotations

import importlib
import logging
import pkgutil
import threading
import time
from collections.abc import Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.vision import weights
from app.vision.base_model import BaseVisionModel, ModelSpec

logger = logging.getLogger(__name__)

PLUGIN_PACKAGE = "app.vision.plugins"
DYNAMIC_REFRESH_SECONDS = 2.0


def _signature(cls: type[BaseVisionModel]) -> str:
    """What makes two builds of a dynamic plugin the same model."""
    extra = getattr(cls, "weight_paths", None)
    return cls.spec.model_dump_json(exclude={"config_schema"}) + repr(extra) + repr(
        cls.spec.config_schema.model_json_schema())


class ModelRegistry:
    def __init__(self) -> None:
        self._classes: dict[str, type[BaseVisionModel]] = {}
        self._lock = threading.Lock()
        self._discovered = False
        self._sources: list[Callable[[], list[type[BaseVisionModel]]]] = []
        self._dynamic: set[str] = set()
        self._refreshed_at = 0.0

    # ------------------------------------------------------------ discovery
    def register(self, cls: type[BaseVisionModel]) -> type[BaseVisionModel]:
        spec = getattr(cls, "spec", None)
        if not isinstance(spec, ModelSpec):
            raise TypeError(f"{cls.__name__} has no ModelSpec")
        with self._lock:
            existing = self._classes.get(spec.model_id)
            if existing is not None and existing is not cls:
                raise ValueError(f"Duplicate model_id '{spec.model_id}'")
            self._classes[spec.model_id] = cls
        return cls

    def unregister(self, model_id: str) -> None:
        with self._lock:
            self._classes.pop(model_id, None)

    def discover(self) -> None:
        if self._discovered:
            return
        package = importlib.import_module(PLUGIN_PACKAGE)
        for info in pkgutil.iter_modules(package.__path__):
            if not info.ispkg:
                continue
            name = f"{PLUGIN_PACKAGE}.{info.name}"
            try:
                module = importlib.import_module(name)
                source = getattr(module, "DYNAMIC_SOURCE", None)
                if source is not None:
                    self._sources.append(source)
                    continue
                plugin = getattr(module, "PLUGIN", None)
                if plugin is None:
                    logger.warning("Plugin package %s has no PLUGIN attribute; skipped", name)
                    continue
                self.register(plugin)
            except Exception:
                logger.exception("Failed to import model plugin %s", name)
        self._discovered = True
        logger.info("Registered models: %s", ", ".join(sorted(self._classes)))

    def add_dynamic_source(self, source: Callable[[], list[type[BaseVisionModel]]]) -> None:
        self._sources.append(source)
        self._refreshed_at = 0.0

    def refresh_dynamic(self, *, force: bool = False) -> None:
        """Re-read dynamic plugins (trained models) from their sources."""
        if not self._sources:
            return
        if not force and time.monotonic() - self._refreshed_at < DYNAMIC_REFRESH_SECONDS:
            return
        found: dict[str, type[BaseVisionModel]] = {}
        for source in self._sources:
            try:
                for cls in source():
                    found[cls.spec.model_id] = cls
            except Exception:
                logger.exception("Dynamic model source %s failed", getattr(source, "__name__", source))
                return  # keep the previous set rather than dropping every model
        with self._lock:
            for model_id in self._dynamic - set(found):
                self._classes.pop(model_id, None)
            for model_id, cls in found.items():
                current = self._classes.get(model_id)
                if current is not None and model_id not in self._dynamic:
                    logger.warning("Dynamic model '%s' clashes with a built-in plugin; skipped", model_id)
                    continue
                # Keep the existing class when nothing changed, so a loaded instance is reused.
                if current is None or _signature(current) != _signature(cls):
                    self._classes[model_id] = cls
            self._dynamic = {m for m in found if m in self._classes}
            self._refreshed_at = time.monotonic()

    def is_dynamic(self, model_id: str) -> bool:
        return model_id in self._dynamic

    # --------------------------------------------------------------- access
    def ids(self) -> list[str]:
        self.discover()
        self.refresh_dynamic()
        return sorted(self._classes)

    def get_class(self, model_id: str) -> type[BaseVisionModel]:
        self.discover()
        if model_id not in self._classes:
            self.refresh_dynamic(force=True)  # e.g. a model that finished training a moment ago
        try:
            return self._classes[model_id]
        except KeyError:
            raise KeyError(model_id) from None

    def get_spec(self, model_id: str) -> ModelSpec:
        return self.get_class(model_id).spec

    def specs(self) -> list[ModelSpec]:
        self.discover()
        self.refresh_dynamic()
        return [self._classes[k].spec for k in sorted(self._classes)]

    def providers_of(self, data_type: str) -> list[ModelSpec]:
        return [s for s in self.specs() if data_type in s.produces]

    # --------------------------------------------------------------- status
    @staticmethod
    def status_of(spec: ModelSpec) -> tuple[str, str | None]:
        from app.models.analysis import ModelStatus

        missing = [w for w in spec.weights if not weights.is_present(w)]
        if not missing:
            return ModelStatus.AVAILABLE.value, None
        names = ", ".join(w.name for w in missing)
        size = sum(w.size_mb or 0 for w in missing)
        size_txt = f" (~{size:.0f} MB)" if size else ""
        manual = [w for w in missing if not weights.is_downloadable_in_app(w)]
        if manual:
            names = ", ".join(w.name for w in manual)
            return (ModelStatus.WEIGHTS_MISSING.value,
                    f"Not installed: {names}{size_txt}. Install once with "
                    f"`python scripts/download_weights.py {manual[0].name}`.")
        if settings.allow_model_download:
            return ModelStatus.NOT_DOWNLOADED.value, f"{names}{size_txt} will be downloaded on first use."
        return ModelStatus.WEIGHTS_MISSING.value, f"Missing weights: {names}. Downloads are disabled."

    def sync_to_db(self, db: Session) -> None:
        """Upsert every registered model; mark rows of removed plugins as disabled."""
        from app.models.analysis import ModelStatus, VisionModel

        rows = {r.model_id: r for r in db.scalars(select(VisionModel)).all()}
        for spec in self.specs():
            status, detail = self.status_of(spec)
            public = spec.public_dict()
            row = rows.pop(spec.model_id, None) or VisionModel(model_id=spec.model_id)
            row.name = spec.name
            row.category = spec.category
            row.version = spec.version
            row.description = spec.description
            row.license = spec.license
            row.kind = spec.kind
            row.weights_info = public["weights"]
            row.config_schema = public["config_schema"]
            row.default_config = public["default_config"]
            row.requires = spec.requires
            row.produces = spec.produces
            row.status = status
            row.status_detail = detail
            row.is_active = True
            db.add(row)
        for row in rows.values():
            row.is_active = False
            row.status = ModelStatus.DISABLED.value
            row.status_detail = "Plugin is no longer installed."
        db.commit()


registry = ModelRegistry()
