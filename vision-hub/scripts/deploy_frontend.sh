#!/usr/bin/env bash
# Build the frontend against a deployed backend and publish it to surge.sh.
#
#   ./scripts/deploy_frontend.sh http://<server-ip>:8000 [domain]
#
set -euo pipefail

API_URL="${1:-}"
DOMAIN="${2:-visionhub.surge.sh}"
if [[ ! "$API_URL" =~ ^https?://[^/]+/?$ ]]; then
  echo "Usage: $0 http://<server-ip>:8000 [domain]   (no /api at the end)" >&2
  exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/../frontend"
[[ -d node_modules ]] || npm ci
VITE_API_BASE_URL="$API_URL" npm run build
cp dist/index.html dist/200.html   # surge serves this for client-side routes such as /videos
npx --yes surge dist "$DOMAIN"

if [[ "$API_URL" == http://* ]]; then
  echo "Open http://$DOMAIN (not https: browsers block an https page from calling an http API)."
fi
