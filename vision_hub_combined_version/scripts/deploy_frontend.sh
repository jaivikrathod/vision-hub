#!/usr/bin/env bash
# Build the frontend against a deployed backend and publish it to surge.sh.
#
#   ./scripts/deploy_frontend.sh https://<backend-host> [domain]
#
# The backend must use https: surge redirects visitors to https, and browsers block an
# https page from calling an http API.
#
set -euo pipefail

API_URL="${1:-}"
API_URL="${API_URL%/}"
DOMAIN="${2:-visionhub.surge.sh}"
if [[ ! "$API_URL" =~ ^https://[a-z0-9.-]+(:[0-9]+)?$ ]]; then
  echo "Usage: $0 https://<backend-host> [domain]" >&2
  echo "Use the real https address of the backend, with no /api at the end." >&2
  exit 1
fi

# Check the backend before publishing a site that depends on it.
if ! headers="$(curl -fsS -m 15 -D - -o /dev/null -H "Origin: https://$DOMAIN" "$API_URL/api/system/health")"; then
  echo "The backend does not answer at $API_URL. Nothing was published." >&2
  exit 1
fi
if ! grep -qi "^access-control-allow-origin: https://$DOMAIN" <<<"$headers"; then
  echo "The backend does not allow https://$DOMAIN: add it to CORS_ORIGINS in its .env. Nothing was published." >&2
  exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/../frontend"
[[ -d node_modules ]] || npm ci
VITE_API_BASE_URL="$API_URL" npm run build
cp dist/index.html dist/200.html   # surge serves this for client-side routes such as /videos
npx --yes surge dist "$DOMAIN"

echo "Open https://$DOMAIN"
