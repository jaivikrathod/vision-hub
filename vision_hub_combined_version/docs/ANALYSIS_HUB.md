# Analysis hub

The analysis hub (`/hub` in the app) runs models on **images and videos**: your
own trained project models, plus built-in person detection, pose, tracking and
activity recognition. It is the vision-hub engine, merged into this project.

## The workflow end to end

1. **Project.** Create a project, choose its task (detection, segmentation or
   classification) and add its classes.
2. **Annotate** the images.
3. **Dataset.** Generate a dataset version, or export it as YOLO, COCO or a
   project package.
4. **Train.** Each run becomes a new **model version** (v1, v2, …). Old
   versions are never overwritten.
5. **Analyse.** On the Train page, click **Analyse media** next to a version.
   Or go to **Analyse → New analysis**, pick images or videos, and pick the
   models to run.
6. **Results.** Open the result to see:
   - the media with a live overlay;
   - object counts per class, and unique objects for videos with tracking;
   - objects and people over time;
   - tracked-object and person tables;
   - an annotated MP4 (videos) or JPEG (images) to download;
   - a reproducibility panel with the model versions, weight hashes and exact
     settings.

## Models

| Model | Works on | What it gives you |
|---|---|---|
| *Project* · v*N* (one per training version) | images, videos | **Detection:** boxes and classes. **Segmentation:** outlines too. **Classification:** a label per frame. Optional ByteTrack tracking on video gives unique-object counts. |
| Human Detection & Pose | images, videos | Person boxes, 17 keypoints and posture |
| Human Tracking | videos | Stable person IDs and trajectories |
| Activity (pose-based) | videos | Walking, running, sitting, falling… per person |
| Activity (X-CLIP) | videos | Zero-shot activities from text prompts (optional, ~790 MB) |

A trained model appears in the hub as soon as its run **completes or is
stopped** and its weights file is on disk. Its settings are:

- confidence and overlap (NMS) thresholds;
- best or last weights;
- a class filter;
- inference size (defaults to the size it was trained at);
- tracking options.

Several trained models can run in one analysis. Each object records which model
found it.

The planner adds required models automatically: selecting Activity adds Pose
and Tracking. It also refuses models that cannot run on the selected media: you
cannot track or recognise activity in a still image.

## Running it

`./start.sh` (or `make dev`) starts the API, the **analysis worker** and the
frontend. The worker processes queued analyses one at a time. If it is not
running, analyses wait in the queue and the app says so.

```bash
make worker      # the worker alone, e.g. in its own terminal
make weights     # install pose (+ X-CLIP) weights once, for offline use
.venv/bin/python scripts/download_weights.py --from /path/to/old/model_weights   # reuse a copy
```

## Where things are stored

Everything lives under `DATA_ROOT/analysis/`:

| Folder | Contents |
|---|---|
| `uploads/` | The files you uploaded |
| `playback/` | H.264 copies of videos the browser cannot play |
| `thumbnails/` | Thumbnails |
| `results/<job>/<model>/` | Per-frame results: gzipped JSON lines in 10 s chunks |
| `exports/<job>/` | The annotated MP4 or JPEG |

The database stores only metadata and summaries, never pixels.

## Coordinates

Results are in pixels of the *processing frame*: the media after any
downscaling (`MAX_INFERENCE_HEIGHT`, 1080 by default). `coord_width` and
`coord_height` in the results give that size. Images are read with their EXIF
rotation applied, exactly as the annotation canvas and training read them. The
frontend maps results to the screen with `fitToViewport` from
`utils/geometry.ts`.

## API

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/media/upload` | Upload an image or video (multipart `file`) |
| `GET` | `/api/media` | List media (filters: `kind`, `status`, `search`) |
| `GET` | `/api/media/{id}/stream` | The file for the browser |
| `GET` | `/api/media/{id}/thumbnail` | Its thumbnail |
| `GET` | `/api/vision-models` | Trained and built-in models (`?project_id=` filters) |
| `GET` | `/api/vision-models/{id}` | A model's details, including its settings schema |
| `POST` | `/api/analysis/plan` | Validate a request and get the run order and a time estimate |
| `POST` | `/api/analysis/start` | Queue an analysis `{video_id, models, configs, options}` |
| `GET` | `/api/analysis/{id}/status` | Progress |
| `GET` | `/api/analysis/{id}/progress` | Progress as server-sent events |
| `GET` | `/api/analysis/{id}/results` | Results summary |
| `GET` | `/api/analysis/{id}/frames?start&end` | Per-frame overlay data for a time range (≤ 60 s) |
| `GET` | `/api/analysis/{id}/objects` | Tracked objects |
| `GET` | `/api/analysis/{id}/persons` | Tracked people |
| `GET` | `/api/analysis/{id}/activities` | Activity segments |
| `GET` | `/api/analysis/{id}/annotated-video` | The annotated output |
| `GET` | `/api/hub/dashboard` | Overview figures |
| `GET` | `/api/hub/system` | System and worker status |
| `POST` | `/api/hub/cleanup?days=N` | Delete old results |

`video_id` is the media id (the name is kept from vision-hub). It works for
images too.

## Adding a model

Add a package under `backend/app/vision/plugins/` that exposes `PLUGIN`, a
`BaseVisionModel` subclass with a `ModelSpec`. Declare:

- `requires` and `produces`, using the types in `data_types.py`;
- `input_types` (`["image", "video"]` or `["video"]`).

The API, worker, settings form and results pages need no changes. Import heavy
libraries inside `load()` so the API process stays light.
