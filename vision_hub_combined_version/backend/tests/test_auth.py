"""Accounts: sign-in, protected routes, and that nobody sees another account's data."""

from __future__ import annotations

import re

import pytest
from sqlalchemy import func, select

from app import ownership
from app.database import session_scope
from app.models import (
    AnalysisJob,
    AuthSession,
    Base,
    Dataset,
    Image,
    InferenceRun,
    Project,
    TrainingRun,
    User,
    Video,
    VisionModel,
)
from app.services import auth_service

PUBLIC = {"/api/system/health", "/api/auth/status", "/api/auth/signup", "/api/auth/signin",
          "/api/auth/signout"}
PASSWORD = "correct horse"


@pytest.fixture
def auth_on(monkeypatch):
    from app.config import get_settings

    def configure(**values: str) -> None:
        for name, value in {"AUTH_ENABLED": "true", **values}.items():
            monkeypatch.setenv(name, value)
        get_settings.cache_clear()

    configure()
    auth_service.failed_sign_ins.clear()
    auth_service.sign_ups.clear()
    yield configure
    get_settings.cache_clear()


def _sign_up(client, email: str) -> dict:
    response = client.post("/api/auth/signup", json={"email": email, "password": PASSWORD})
    assert response.status_code == 201, response.text
    return response.json()


def _header(account: dict) -> dict[str, str]:
    return {"Authorization": f"Bearer {account['token']}"}


@pytest.fixture
def two_users(client, auth_on, image_dir):
    """Ann owns one of everything; Bob owns nothing."""
    ann, bob = _sign_up(client, "ann@example.test"), _sign_up(client, "bob@example.test")
    project = client.post("/api/projects", json={"name": "Private", "classes": ["cat"]},
                          headers=_header(ann)).json()
    client.post(f"/api/projects/{project['id']}/import", json={"directory": str(image_dir)},
                headers=_header(ann))
    image = client.get(f"/api/projects/{project['id']}/images", headers=_header(ann)).json()["items"][0]
    boxes = client.put(
        f"/api/images/{image['id']}/annotations", headers=_header(ann),
        json={"annotations": [{"class_label_id": project["classes"][0]["id"],
                               "x1": 1, "y1": 1, "x2": 20, "y2": 20}], "mark_reviewed": True},
    ).json()
    with session_scope() as db:
        ann_id = db.scalar(select(User.id).where(User.email == "ann@example.test"))
        dataset = Dataset(project_id=project["id"], version="v1", root_path="/nowhere")
        run = TrainingRun(project_id=project["id"], run_id="run_ann", version=1, status="completed",
                          base_model="yolo11n.pt", output_dir="/nowhere")
        prediction = InferenceRun(project_id=project["id"], run_id="pred_ann", weights_path="/nowhere",
                                  output_dir="/nowhere")
        video = Video(owner_id=ann_id, kind="image", filename="a.jpg", stored_filename="a.jpg",
                      file_path="a.jpg", file_size=1, file_hash="h", status="ready")
        db.add_all([dataset, run, prediction, video])
        db.flush()
        job = AnalysisJob(video_id=video.id, status="completed")
        db.add_all([job, VisionModel(model_id=f"trained-{run.id}", name="Ann's model", category="c",
                                     version="1", description="", license="", kind="yolo")])
        db.flush()
        ids = {"project_id": project["id"], "image_id": image["id"], "annotation_id": boxes[0]["id"],
               "class_id": project["classes"][0]["id"], "dataset_id": dataset.id, "video_id": video.id,
               "job_id": job.id, "model_id": f"trained-{run.id}", "name": "x"}
    return ann, bob, ids


def _api_routes(client):
    """Every (method, path) the application serves, however its routers are nested."""
    paths = client.app.openapi()["paths"]
    return [(method.upper(), path) for path, item in paths.items() for method in item
            if path.startswith("/api/")]


# --- Signing in --------------------------------------------------------
def test_sign_up_sign_in_and_sign_out(client, auth_on):
    account = _sign_up(client, "  Ann@Example.test ")
    assert account["email"] == "ann@example.test"
    again = client.post("/api/auth/signin", json={"email": "ANN@example.test", "password": PASSWORD})
    assert again.status_code == 200
    assert client.get("/api/projects", headers=_header(again.json())).status_code == 200

    assert client.post("/api/auth/signout", headers=_header(again.json())).status_code == 204
    assert client.get("/api/projects", headers=_header(again.json())).status_code == 401
    # Other devices stay signed in.
    assert client.get("/api/projects", headers=_header(account)).status_code == 200


def test_bad_sign_ups_and_sign_ins(client, auth_on):
    _sign_up(client, "ann@example.test")
    post = client.post
    assert post("/api/auth/signup", json={"email": "ann@example.test", "password": PASSWORD}).status_code == 409
    assert post("/api/auth/signup", json={"email": "nope", "password": PASSWORD}).status_code == 422
    assert post("/api/auth/signup", json={"email": "b@example.test", "password": "short"}).status_code == 422
    wrong = post("/api/auth/signin", json={"email": "ann@example.test", "password": "wrong"})
    unknown = post("/api/auth/signin", json={"email": "who@example.test", "password": "wrong"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_password_guessing_is_limited(client, auth_on):
    _sign_up(client, "ann@example.test")
    for _ in range(10):
        client.post("/api/auth/signin", json={"email": "ann@example.test", "password": "wrong"})
    blocked = client.post("/api/auth/signin", json={"email": "ann@example.test", "password": PASSWORD})
    assert blocked.status_code == 429


def test_sign_up_code_and_closed_sign_up(client, auth_on):
    auth_on(SIGNUP_CODE="team-only")
    body = {"email": "ann@example.test", "password": PASSWORD}
    assert client.post("/api/auth/signup", json=body).status_code == 403
    assert client.post("/api/auth/signup", json={**body, "code": "team-only"}).status_code == 201
    auth_on(ALLOW_SIGNUP="false")
    other = {"email": "bob@example.test", "password": PASSWORD, "code": "team-only"}
    assert client.post("/api/auth/signup", json=other).status_code == 403


def test_secrets_are_stored_hashed_and_sessions_expire(client, auth_on):
    from datetime import timedelta

    account = _sign_up(client, "ann@example.test")
    with session_scope() as db:
        user, stored = db.scalar(select(User)), db.scalar(select(AuthSession))
        assert PASSWORD not in user.password_hash
        assert account["token"] not in (stored.token_hash, stored.media_token_hash)
        stored.expires_at -= timedelta(days=31)
    assert client.get("/api/projects", headers=_header(account)).status_code == 401


def test_changing_a_password_signs_out_everywhere(client, auth_on):
    account = _sign_up(client, "ann@example.test")
    with session_scope() as db:
        auth_service.set_password(db, "ann@example.test", "another password")
    assert client.get("/api/projects", headers=_header(account)).status_code == 401
    assert client.post("/api/auth/signin", json={"email": "ann@example.test",
                                                 "password": "another password"}).status_code == 200


def test_local_use_needs_no_account(client):
    assert client.get("/api/auth/status").json()["enabled"] is False
    assert client.get("/api/projects").status_code == 200


# --- Protection --------------------------------------------------------
def test_every_route_needs_a_signed_in_user(client, auth_on):
    routes = _api_routes(client)
    assert len(routes) > 60
    for method, path in routes:
        if path in PUBLIC:
            continue
        url = re.sub(r"\{[^}]+\}", "1", path)
        for query in ("", "?media_token=wrong"):
            assert client.request(method, url + query).status_code == 401, (method, path)


def test_media_token_only_opens_files(client, two_users):
    ann, _, ids = two_users
    query = f"?media_token={ann['media_token']}"
    assert client.get(f"/api/images/{ids['image_id']}/file{query}").status_code == 200
    assert client.get(f"/api/projects/{ids['project_id']}/export/coco{query}").status_code == 200
    assert client.get(f"/api/projects{query}").status_code == 401
    assert client.delete(f"/api/images/{ids['image_id']}{query}").status_code == 401
    assert client.get("/api/projects", headers={"Authorization": f"Bearer {ann['media_token']}"}
                      ).status_code == 401


# --- Separation --------------------------------------------------------
def test_other_accounts_cannot_reach_anything_by_id(client, two_users):
    ann, bob, ids = two_users
    checked = 0
    for method, path in _api_routes(client):
        names = re.findall(r"\{(\w+)\}", path)
        if not names:
            continue
        values = {**ids, "run_id": "pred_ann" if "/inference/" in path else "run_ann"}
        url = re.sub(r"\{(\w+)\}", lambda m: str(values[m[1]]), path)
        if path.endswith("/inference/{run_id}/image"):
            url += "?name=x"
        # A missing or empty body may be refused first (422); nothing may succeed.
        response = client.request(method, url, headers=_header(bob), json={} if method != "GET" else None)
        assert response.status_code in ((404,) if method in ("GET", "DELETE") else (404, 422)), (
            method, path, response.status_code, response.text[:200])
        checked += 1
    assert checked > 45
    # Ann still has everything.
    assert client.get(f"/api/projects/{ids['project_id']}", headers=_header(ann)).json()["stats"][
        "total_annotations"] == 1


def test_other_accounts_cannot_reach_anything_through_a_body(client, two_users):
    _, bob, ids = two_users
    mine = client.post("/api/projects", json={"name": "Mine", "classes": ["dog"]}, headers=_header(bob)).json()
    pid = mine["id"]
    for path, body in [
        ("/api/ai/segment", {"image_id": ids["image_id"], "points": [{"x": 5, "y": 5}]}),
        ("/api/inference", {"project_id": ids["project_id"], "image_id": ids["image_id"]}),
        ("/api/inference", {"project_id": pid, "run_id": "run_ann", "image_id": ids["image_id"]}),
        ("/api/active-learning", {"project_id": ids["project_id"]}),
        ("/api/analysis/plan", {"video_id": ids["video_id"], "models": ["human_pose"]}),
        ("/api/analysis/start", {"video_id": ids["video_id"], "models": ["human_pose"]}),
        (f"/api/projects/{pid}/training/start", {"dataset_id": ids["dataset_id"]}),
        (f"/api/projects/{pid}/training/start", {"training_mode": "continue", "base_run_id": "run_ann"}),
    ]:
        response = client.post(path, json=body, headers=_header(bob))
        assert response.status_code in (400, 404, 422), (path, response.text)
        assert "Private" not in response.text
    client.post(f"/api/projects/{pid}/images/delete", json={"image_ids": [ids["image_id"]]}, headers=_header(bob))
    with session_scope() as db:
        assert db.get(Image, ids["image_id"]) is not None


def test_lists_and_totals_only_count_your_own(client, two_users):
    ann, bob, _ = two_users
    get = lambda path, who: client.get(path, headers=_header(who)).json()  # noqa: E731
    assert len(get("/api/projects", ann)) == 1 and get("/api/projects", bob) == []
    assert get("/api/media", ann)["total"] == 1 and get("/api/media", bob)["total"] == 0
    assert get("/api/analysis", ann)["total"] == 1 and get("/api/analysis", bob)["total"] == 0
    mine, theirs = get("/api/hub/dashboard", ann), get("/api/hub/dashboard", bob)
    assert (mine["total_videos"], mine["total_jobs"]) == (1, 1)
    assert (theirs["total_videos"], theirs["total_jobs"], theirs["recent_jobs"]) == (0, 0, [])
    assert mine["total_models"] == theirs["total_models"] + 1


def test_two_accounts_may_use_the_same_project_name(client, two_users):
    _, bob, ids = two_users
    created = client.post("/api/projects", json={"name": "Private"}, headers=_header(bob))
    assert created.status_code == 201
    with session_scope() as db:
        slugs = db.scalars(select(Project.slug)).all()
    assert len(set(slugs)) == 2
    assert client.post("/api/projects", json={"name": "Private"}, headers=_header(bob)).status_code == 409


def test_every_user_table_is_filtered(client, two_users):
    """A new table must be added to ownership._criteria, or listed here as shared."""
    shared = {"users", "auth_sessions", "model_benchmarks"}
    with session_scope() as db:
        bob_id = db.scalar(select(User.id).where(User.email == "bob@example.test"))
    covered = {c.entity.local_table.name for c in ownership._criteria(bob_id)}
    assert covered == set(Base.metadata.tables) - shared
    with session_scope() as db:
        ownership.scope_session(db, bob_id)
        for mapper in Base.registry.mappers:
            if mapper.local_table.name in shared:
                continue
            if mapper.class_ is VisionModel:  # built-in models are for everyone, trained ones are not
                visible = db.scalars(select(VisionModel.model_id)).all()
                assert visible and not any(m.startswith("trained-") for m in visible)
                continue
            assert db.scalar(select(func.count(mapper.class_.id))) == 0, mapper
            assert db.scalars(select(mapper.class_)).all() == [], mapper


def test_adopting_data_from_before_accounts(client, auth_on):
    with session_scope() as db:
        db.add(Project(name="Old", slug="old"))
    ann = _sign_up(client, "ann@example.test")
    assert client.get("/api/projects", headers=_header(ann)).json() == []
    with session_scope() as db:
        assert auth_service.adopt_data(db, "ann@example.test") == (1, 0)
    assert [p["name"] for p in client.get("/api/projects", headers=_header(ann)).json()] == ["Old"]


def test_browser_prediction_upload_works_with_an_import_allowlist(client, auth_on, tmp_path):
    """The upload is saved in the project folder, which the allow-list does not contain."""
    from app.config import get_settings
    from app.errors import PathAccessError
    from app.schemas.inference import InferenceRequest
    from app.services.inference_service import InferenceService

    auth_on(ALLOWED_IMPORT_ROOTS=str(tmp_path / "import"))
    folder = get_settings().projects_dir
    for slug in ("mine", "theirs"):
        (folder / slug / "uploads").mkdir(parents=True)
        (folder / slug / "uploads" / "a.jpg").write_bytes(b"x")
    with session_scope() as db:
        project = Project(name="Mine", slug="mine")
        db.add(project)
        db.flush()

        def resolve(path):
            request = InferenceRequest(project_id=project.id, image_path=str(path))
            return InferenceService(db)._resolve_sources(project, request)[0]

        assert resolve(folder / "mine/uploads/a.jpg") == [(folder / "mine/uploads/a.jpg").resolve()]
        for blocked in ("theirs/uploads/a.jpg", "mine/uploads/../../theirs/uploads/a.jpg"):
            with pytest.raises(PathAccessError):
                resolve(folder / blocked)
