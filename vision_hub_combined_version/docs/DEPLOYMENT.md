# Deployment on your own server

By default Vision Hub runs on one computer. This guide covers the hosted setup: the backend
in Docker on your server, and the frontend on surge.sh.

**This changes the privacy model.** Images and videos are uploaded to the server and stored
there, and the API has no login: anyone who can reach its address can view, change and
delete everything. The rest of the documentation describes the local setup.

## Backend

Run on the server, in this folder:

```bash
cp .env.server.example .env      # port, allowed frontend, limits
docker compose up -d --build
docker compose ps                # api should be "healthy"
docker compose logs -f
```

Data (database, images, models) is kept in the `vision-hub_data` Docker volume and survives
rebuilds. `docker compose down -v` deletes it.

The frontend is served over https, so the backend needs an https address too. With Caddy:

```
visionhub.example.com {
	reverse_proxy <server-private-ip>:8010
}
```

## Frontend

Run on your own machine:

```bash
./scripts/deploy_frontend.sh https://visionhub.example.com visionhub.surge.sh
```

The script checks that the backend answers and allows the site before it publishes. The site's
address must be listed in `CORS_ORIGINS` in the server's `.env`.

## Differences from the local setup

- **Adding images:** upload them in the browser. Options that take a folder or file path refer
  to the server, and only `/app/data/import` is allowed. To put files there:
  `docker compose cp my_folder api:/app/data/import/`
- **X-CLIP activity model (optional, ~790 MB):**
  `docker compose exec api python /app/scripts/download_weights.py activity_xclip`
- **Training** runs inside the `api` container, so restarting it stops a running training.
