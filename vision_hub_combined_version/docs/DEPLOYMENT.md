# Deployment on your own server

By default Vision Hub runs on one computer. This guide covers the hosted setup: the backend
in Docker on your server, and the frontend on surge.sh.

**This changes the privacy model.** Images and videos are uploaded to the server and stored
there. Everyone signs in, and each account sees only its own projects, media, models and
results, but whoever runs the server can read all of it. The rest of the documentation
describes the local setup, which has no accounts.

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

## Accounts

`docker-compose.server.yml` turns accounts on (`AUTH_ENABLED`). In `.env`:

- `SIGNUP_CODE=some-secret` lets only people who know the code create an account. Without it,
  anyone who finds the site can sign up, store files and start training on the server.
- `ALLOW_SIGNUP=false` stops new accounts. Existing ones keep working.

Run `docker compose up -d` after changing `.env`. There is no email server, so forgotten
passwords are reset on the server. This also signs the account out everywhere:

```bash
docker compose exec api python -m app.cli set-password someone@example.com
```

Data created before accounts were turned on is hidden until it is given to an account:

```bash
docker compose exec api python -m app.cli adopt-data someone@example.com
```

Images, videos and downloads are opened with a separate token in their URL, which cannot
change anything. Do not share those links: they work until the account signs out.

## Frontend

Run on your own machine:

```bash
./scripts/deploy_frontend.sh https://visionhub.example.com visionhub.surge.sh
```

The script checks that the backend answers and allows the site before it publishes. The site's
address must be listed in `CORS_ORIGINS` in the server's `.env`.

## Differences from the local setup

- **Shared folder:** every account can import from `/app/data/import`.
- **Adding images:** upload them in the browser. Options that take a folder or file path refer
  to the server, and only `/app/data/import` is allowed. To put files there:
  `docker compose cp my_folder api:/app/data/import/`
- **X-CLIP activity model (optional, ~790 MB):**
  `docker compose exec api python /app/scripts/download_weights.py activity_xclip`
- **Training** runs inside the `api` container, so restarting it stops a running training.
