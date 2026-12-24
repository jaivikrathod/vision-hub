"""Image import, upload, listing and thumbnail services.

Two ways in:

* **Import a folder** (by path): images are read where they are. Only their
  absolute paths, dimensions and a content hash are recorded; the pixels stay
  where the user put them, and removing the image never touches that file.
* **Upload** (from the browser): the files are copied into
  ``DATA_ROOT/projects/<slug>/uploads``. The app owns those copies, so removing
  such an image also deletes its copy.
"""

from __future__ import annotations

import logging
import uuid
from pathlib import Path
from typing import BinaryIO

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import ImageLoadError, NotFoundError
from app.models import Annotation, Image, Project
from app.schemas.image import ImageUpdate, ImportRequest, ImportResult
from app.utils.attributes import clean_attribute_values
from app.utils.imaging import hash_file, make_thumbnail, probe_image
from app.utils.paths import is_image_file, iter_image_files, resolve_user_directory, unique_path

#: Largest single image accepted by upload. Real photos are far smaller.
MAX_UPLOAD_BYTES = 200 * 1024 * 1024

logger = logging.getLogger(__name__)


class ImageService:
    """Registers local images with a project and serves their metadata."""

    def __init__(self, session: Session) -> None:
        self.session = session
        self.settings = get_settings()

    # --- Import --------------------------------------------------------
    def import_directory(self, project: Project, payload: ImportRequest) -> ImportResult:
        """Recursively register every supported image found under a folder."""
        directory = resolve_user_directory(payload.directory)
        files = iter_image_files(directory, recursive=payload.recursive)
        result = ImportResult(total_found=len(files))

        known_paths = set(
            self.session.scalars(
                select(Image.file_path).where(Image.project_id == project.id)
            )
        )
        known_hashes = set(
            self.session.scalars(
                select(Image.content_hash).where(
                    Image.project_id == project.id, Image.content_hash != ""
                )
            )
        )

        for path in files:
            absolute = str(path.resolve())
            if absolute in known_paths:
                result.skipped_existing += 1
                continue

            try:
                width, height = probe_image(path)
            except ImageLoadError as exc:
                result.failed += 1
                result.errors.append(f"{path.name}: {exc.message}")
                logger.warning("Skipping unreadable image %s", path.name)
                continue

            digest = hash_file(path)
            if payload.skip_duplicates and digest in known_hashes:
                result.skipped_duplicates += 1
                continue

            self.session.add(
                Image(
                    project_id=project.id,
                    file_path=absolute,
                    filename=path.name,
                    width=width,
                    height=height,
                    file_size=path.stat().st_size,
                    content_hash=digest,
                )
            )
            known_paths.add(absolute)
            known_hashes.add(digest)
            result.imported += 1

        self.session.flush()
        logger.info(
            "Imported %d images into project %s (%d duplicates, %d failed)",
            result.imported, project.slug, result.skipped_duplicates, result.failed,
        )
        return result

    def uploads_dir(self, project: Project) -> Path:
        """Where uploaded copies of this project's images live."""
        return self.settings.projects_dir / project.slug / "uploads"

    def import_uploads(
        self,
        project: Project,
        files: list[tuple[str, BinaryIO]],
        *,
        skip_duplicates: bool = True,
    ) -> ImportResult:
        """Copy uploaded image files into the project and register them.

        ``files`` holds ``(original filename, readable stream)`` pairs. Anything
        that is not a readable image is reported and discarded, never kept.
        """
        result = ImportResult(total_found=len(files))
        target_dir = self.uploads_dir(project)
        target_dir.mkdir(parents=True, exist_ok=True)
        known_hashes = set(
            self.session.scalars(
                select(Image.content_hash).where(
                    Image.project_id == project.id, Image.content_hash != ""
                )
            )
        )
        for original_name, stream in files:
            name = _clean_upload_name(original_name)
            if not is_image_file(Path(name)):
                result.failed += 1
                result.errors.append(f"{name}: not a supported image type")
                continue
            temporary = target_dir / f".upload-{uuid.uuid4().hex}{Path(name).suffix.lower()}"
            try:
                written = _copy_limited(stream, temporary, MAX_UPLOAD_BYTES)
                if written == 0:
                    raise ImageLoadError(f"{name} is empty")
                width, height = probe_image(temporary)
                digest = hash_file(temporary)
                if skip_duplicates and digest in known_hashes:
                    temporary.unlink(missing_ok=True)
                    result.skipped_duplicates += 1
                    continue
                final = unique_path(target_dir / name)
                temporary.replace(final)
            except ImageLoadError as exc:
                temporary.unlink(missing_ok=True)
                result.failed += 1
                result.errors.append(f"{name}: {exc.message}")
                continue
            except BaseException:
                temporary.unlink(missing_ok=True)
                raise
            self.session.add(
                Image(
                    project_id=project.id,
                    file_path=str(final.resolve()),
                    filename=final.name,
                    width=width,
                    height=height,
                    file_size=written,
                    content_hash=digest,
                )
            )
            known_hashes.add(digest)
            result.imported += 1
        self.session.flush()
        logger.info(
            "Uploaded %d images into project %s (%d duplicates, %d failed)",
            result.imported, project.slug, result.skipped_duplicates, result.failed,
        )
        return result

    def register_file(self, project: Project, path: Path) -> Image | None:
        """Register a single image file; returns None if already present."""
        absolute = str(path.resolve())
        existing = self.session.scalar(
            select(Image).where(Image.project_id == project.id, Image.file_path == absolute)
        )
        if existing is not None:
            return existing

        width, height = probe_image(path)
        image = Image(
            project_id=project.id,
            file_path=absolute,
            filename=path.name,
            width=width,
            height=height,
            file_size=path.stat().st_size,
            content_hash=hash_file(path),
        )
        self.session.add(image)
        self.session.flush()
        return image

    # --- Queries -------------------------------------------------------
    def get_image(self, image_id: int) -> Image:
        image = self.session.get(Image, image_id)
        if image is None:
            raise NotFoundError(f"Image {image_id} was not found")
        return image

    def list_images(
        self,
        project_id: int,
        *,
        offset: int = 0,
        limit: int = 200,
        annotated: bool | None = None,
        search: str | None = None,
    ) -> tuple[list[Image], int]:
        """Paginated image listing. Never returns pixel data."""
        filters = [Image.project_id == project_id]
        if annotated is not None:
            filters.append(Image.is_annotated.is_(annotated))
        if search:
            filters.append(Image.filename.ilike(f"%{search}%"))

        total = self.session.scalar(select(func.count(Image.id)).where(*filters)) or 0
        stmt = (
            select(Image)
            .where(*filters)
            .order_by(Image.filename, Image.id)
            .offset(offset)
            .limit(limit)
        )
        return list(self.session.scalars(stmt)), total

    def annotation_counts(self, image_ids: list[int]) -> dict[int, int]:
        """Number of boxes per image, in one query."""
        if not image_ids:
            return {}
        rows = self.session.execute(
            select(Annotation.image_id, func.count(Annotation.id))
            .where(Annotation.image_id.in_(image_ids))
            .group_by(Annotation.image_id)
        )
        # `rows` is a SQLAlchemy Result, not a sequence of pairs.
        return {image_id: count for image_id, count in rows}  # noqa: C416

    def neighbours(self, image: Image) -> dict[str, int | None]:
        """Ids of the previous/next image in filename order, for N/P shortcuts."""
        previous = self.session.scalar(
            select(Image.id)
            .where(
                Image.project_id == image.project_id,
                (Image.filename < image.filename)
                | ((Image.filename == image.filename) & (Image.id < image.id)),
            )
            .order_by(Image.filename.desc(), Image.id.desc())
            .limit(1)
        )
        next_id = self.session.scalar(
            select(Image.id)
            .where(
                Image.project_id == image.project_id,
                (Image.filename > image.filename)
                | ((Image.filename == image.filename) & (Image.id > image.id)),
            )
            .order_by(Image.filename, Image.id)
            .limit(1)
        )
        return {"previous_id": previous, "next_id": next_id}

    def update_image(self, image_id: int, payload: ImageUpdate) -> Image:
        image = self.get_image(image_id)
        if payload.is_annotated is not None:
            image.is_annotated = payload.is_annotated
        if payload.split is not None:
            image.split = payload.split or None
        if payload.attributes is not None:
            project = self.session.get(Project, image.project_id)
            assert project is not None
            image.attributes = clean_attribute_values(
                project.attribute_schema or [], payload.attributes
            )
        self.session.flush()
        return image

    def delete_image(self, image_id: int) -> None:
        """Remove the image from the project.

        A file the user imported in place is left alone; an uploaded copy,
        which the app owns, is deleted with it.
        """
        self.delete_images([image_id])

    def delete_images(self, image_ids: list[int], project_id: int | None = None) -> int:
        """Remove several images (and their annotations). Returns how many."""
        images = [self.get_image(image_id) for image_id in dict.fromkeys(image_ids)]
        if project_id is not None and any(image.project_id != project_id for image in images):
            raise NotFoundError("Some of these images do not belong to this project")
        owned: list[Path] = []
        for image in images:
            project = self.session.get(Project, image.project_id)
            if project is not None:
                uploads = self.uploads_dir(project).resolve()
                path = Path(image.file_path)
                if uploads in path.resolve().parents:
                    owned.append(path)
            self._invalidate_thumbnail(image)
            self.session.delete(image)
        self.session.flush()
        for path in owned:
            path.unlink(missing_ok=True)
        return len(images)

    # --- Maintenance ---------------------------------------------------
    def repair_dimensions(self, project_id: int, *, dry_run: bool = False) -> dict[str, int]:
        """Re-probe every image and correct stale stored dimensions.

        Needed for images imported before EXIF orientation was honoured: their
        width/height were recorded unrotated while the browser and OpenCV both
        render them rotated.

        Existing annotations are rescaled by the same ratio, which preserves
        their **fractional** position — and the fraction was always correct,
        because the user drew on the rendered image. So no annotation work is
        lost by this repair.
        """
        from app.models import Annotation

        stats = {"checked": 0, "fixed": 0, "annotations_rescaled": 0, "unreadable": 0}

        for image in self.session.scalars(
            select(Image).where(Image.project_id == project_id)
        ):
            path = Path(image.file_path)
            if not path.is_file():
                continue
            stats["checked"] += 1

            try:
                width, height = probe_image(path)
            except ImageLoadError:
                stats["unreadable"] += 1
                continue

            if (width, height) == (image.width, image.height):
                continue

            stats["fixed"] += 1
            if dry_run:
                continue

            scale_x = width / image.width if image.width else 1.0
            scale_y = height / image.height if image.height else 1.0

            for annotation in self.session.scalars(
                select(Annotation).where(Annotation.image_id == image.id)
            ):
                annotation.x1 *= scale_x
                annotation.x2 *= scale_x
                annotation.y1 *= scale_y
                annotation.y2 *= scale_y
                stats["annotations_rescaled"] += 1

            image.width, image.height = width, height
            self._invalidate_thumbnail(image)

        if not dry_run:
            self.session.flush()
        logger.info("Dimension repair for project %s: %s", project_id, stats)
        return stats

    def _invalidate_thumbnail(self, image: Image) -> None:
        """Drop a cached thumbnail so it is regenerated at the correct rotation."""
        project = self.session.get(Project, image.project_id)
        if project is None:
            return
        cached = self.settings.projects_dir / project.slug / "thumbnails" / f"{image.id}.jpg"
        cached.unlink(missing_ok=True)

    # --- Files ---------------------------------------------------------
    def image_path(self, image: Image) -> Path:
        """Verified on-disk path for serving the original file."""
        path = Path(image.file_path)
        if not path.is_file():
            raise NotFoundError(
                f"Image file is missing from disk: {image.filename}. "
                "It may have been moved or deleted."
            )
        return path

    def thumbnail_path(self, image: Image) -> Path:
        """Path to a cached thumbnail, generating it on first request."""
        project = self.session.get(Project, image.project_id)
        assert project is not None
        cache_dir = self.settings.projects_dir / project.slug / "thumbnails"
        destination = cache_dir / f"{image.id}.jpg"

        source = self.image_path(image)
        if destination.exists() and destination.stat().st_mtime >= source.stat().st_mtime:
            return destination
        return make_thumbnail(source, destination, self.settings.thumbnail_size)


def _clean_upload_name(name: str) -> str:
    """A safe file name from what the browser sent (it may include folders)."""
    base = Path(name.replace("\\", "/")).name.strip()
    cleaned = "".join(c if c.isalnum() or c in "._- " else "_" for c in base).strip(" .")
    return cleaned[:150] or "image"


def _copy_limited(stream: BinaryIO, destination: Path, limit: int) -> int:
    """Copy ``stream`` to ``destination``, refusing anything over ``limit`` bytes."""
    written = 0
    with destination.open("wb") as out:
        while chunk := stream.read(1 << 20):
            written += len(chunk)
            if written > limit:
                raise ImageLoadError(f"larger than {limit // (1024 * 1024)} MB")
            out.write(chunk)
    return written
