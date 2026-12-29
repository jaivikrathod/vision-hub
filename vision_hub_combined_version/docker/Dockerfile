# Optional containerised deployment (CPU). For GPU support see docker/README.md.
#
# Two targets:
#   api  Python only: the API and the analysis worker (docker-compose.server.yml)
#   app  api plus the built frontend, served by FastAPI at / (docker-compose.yml)

FROM node:22-slim AS frontend-build

WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- API and worker ------------------------------------------------------
FROM python:3.12-slim AS api

WORKDIR /app

# Ultralytics installs opencv-python, which needs X11/GL libraries. It shares the cv2
# folder with the headless build, so remove both and reinstall only the headless one.
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt \
    && pip uninstall -y opencv-python opencv-python-headless \
    && pip install --no-cache-dir --no-deps \
        "$(grep -oE '^opencv-python-headless==[0-9.]+' backend/requirements.txt)" \
    && python -c "import cv2"

COPY backend/ ./backend/
COPY scripts/ ./scripts/

# Run as a non-root user. A named volume inherits the ownership of /app/data.
RUN useradd --create-home --uid 1000 appuser \
    && mkdir -p /app/data/import && chown -R appuser:appuser /app/data
USER appuser

ENV PYTHONPATH=/app/backend \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    DATA_ROOT=/app/data \
    HOST=0.0.0.0 \
    PORT=8000 \
    YOLO_OFFLINE=true

WORKDIR /app/backend
EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
    CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/api/system/health', timeout=4)"]

CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

# --- API plus frontend (default target) ----------------------------------
FROM api AS app
COPY --from=frontend-build /build/dist /app/frontend/dist
