"""Uploading images from the browser and removing images in bulk.

Uploads are copies the app owns (under the project folder), so removing one
deletes its copy. Images imported in place are never deleted from disk.
"""

from __future__ import annotations

import io
from pathlib import Path

from PIL import Image as PILImage

from app.config import get_settings


def _jpeg(color: tuple[int, int, int], size=(320, 240)) -> bytes:
    buffer = io.BytesIO()
    PILImage.new("RGB", size, color=color).save(buffer, format="JPEG")
    return buffer.getvalue()


def _new_project(client) -> dict:
    response = client.post("/api/projects", json={"name": "Uploads", "classes": ["kit"]})
    assert response.status_code in (200, 201), response.text
    return response.json()


def test_upload_copies_images_into_the_project(client):
    project = _new_project(client)
    red = _jpeg((200, 0, 0))
    files = [
        ("files", ("holiday/red.jpg", red, "image/jpeg")),       # a folder upload sends sub-paths
        ("files", ("blue.jpg", _jpeg((0, 0, 200), (640, 480)), "image/jpeg")),
        ("files", ("copy-of-red.jpg", red, "image/jpeg")),        # same pixels as red.jpg
        ("files", ("notes.txt", b"hello", "text/plain")),
        ("files", ("broken.jpg", b"not an image", "image/jpeg")),
    ]
    result = client.post(f"/api/projects/{project['id']}/images/upload", files=files).json()

    assert result["imported"] == 2
    assert result["skipped_duplicates"] == 1
    assert result["failed"] == 2 and len(result["errors"]) == 2

    listed = client.get(f"/api/projects/{project['id']}/images").json()
    by_name = {image["filename"]: image for image in listed["items"]}
    assert set(by_name) == {"red.jpg", "blue.jpg"}
    assert (by_name["blue.jpg"]["width"], by_name["blue.jpg"]["height"]) == (640, 480)

    uploads = get_settings().projects_dir / project["slug"] / "uploads"
    assert sorted(p.name for p in uploads.iterdir()) == ["blue.jpg", "red.jpg"], "rejects leave nothing behind"
    assert client.get(f"/api/images/{by_name['red.jpg']['id']}/thumbnail").status_code == 200


def test_same_name_uploads_do_not_overwrite_each_other(client):
    project = _new_project(client)
    for color in ((10, 10, 10), (240, 240, 240)):
        client.post(f"/api/projects/{project['id']}/images/upload",
                    files=[("files", ("photo.jpg", _jpeg(color), "image/jpeg"))])
    names = sorted(i["filename"] for i in client.get(f"/api/projects/{project['id']}/images").json()["items"])
    assert names == ["photo-2.jpg", "photo.jpg"]


def test_bulk_delete_removes_uploaded_copies_but_never_user_files(client, image_dir: Path):
    project = _new_project(client)
    client.post(f"/api/projects/{project['id']}/import", json={"directory": str(image_dir)})
    client.post(f"/api/projects/{project['id']}/images/upload",
                files=[("files", ("upload.jpg", _jpeg((1, 2, 3)), "image/jpeg"))])
    images = client.get(f"/api/projects/{project['id']}/images?limit=100").json()["items"]
    uploaded = next(i for i in images if i["filename"] == "upload.jpg")
    in_place = next(i for i in images if i["filename"] == "image_000.jpg")

    response = client.post(f"/api/projects/{project['id']}/images/delete",
                           json={"image_ids": [uploaded["id"], in_place["id"]]})
    assert response.status_code == 200 and "2 images" in response.json()["message"]

    assert not Path(uploaded["file_path"]).exists(), "the app's own copy is removed"
    assert Path(in_place["file_path"]).exists(), "the user's original is never deleted"
    remaining = client.get(f"/api/projects/{project['id']}/images?limit=100").json()["total"]
    assert remaining == len(images) - 2


def test_bulk_delete_refuses_images_from_another_project(client):
    first, second = _new_project(client), client.post("/api/projects", json={"name": "Other"}).json()
    client.post(f"/api/projects/{first['id']}/images/upload",
                files=[("files", ("a.jpg", _jpeg((5, 5, 5)), "image/jpeg"))])
    image_id = client.get(f"/api/projects/{first['id']}/images").json()["items"][0]["id"]
    response = client.post(f"/api/projects/{second['id']}/images/delete", json={"image_ids": [image_id]})
    assert response.status_code == 404
    assert client.get(f"/api/images/{image_id}").status_code == 200
