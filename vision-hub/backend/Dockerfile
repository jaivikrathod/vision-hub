# One image, two processes: the API (default command) and the analysis worker
# (command overridden in docker-compose.yml).
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    YOLO_CONFIG_DIR=/tmp/ultralytics \
    MPLCONFIGDIR=/tmp/matplotlib \
    HF_HOME=/tmp/huggingface

WORKDIR /app

# Ultralytics installs opencv-python, which needs X11/GL libraries that a server does not
# have. It shares the cv2 folder with the headless build, so remove both and reinstall one.
COPY requirements.txt .
RUN pip install -r requirements.txt \
    && pip uninstall -y opencv-python opencv-python-headless \
    && pip install --no-deps "$(grep -oE '^opencv-python-headless==[0-9.]+' requirements.txt)" \
    && python -c "import cv2"

COPY . .

# Named volumes inherit this ownership when they are first created.
RUN useradd --create-home --uid 1000 app \
    && mkdir -p storage database model_weights \
    && chown -R app:app storage database model_weights
USER app

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
