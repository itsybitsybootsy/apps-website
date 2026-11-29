#!/bin/sh
# One-time Cloudflare setup for the Skinmetrics website analytics Worker.
# Usage: ./setup.sh
# Safe to re-run: skips the D1 creation once wrangler.jsonc has a real id.
set -eu
cd "$(dirname "$0")"

[ -d node_modules ] || npm install
npx wrangler whoami >/dev/null 2>&1 || npx wrangler login

if grep -q '00000000-0000-0000-0000-000000000000' wrangler.jsonc; then
  echo "Creating D1 database skinmetrics-site-analytics (jurisdiction eu) ..."
  # The jurisdiction can only be chosen at creation, never changed later.
  OUT=$(npx wrangler d1 create skinmetrics-site-analytics --jurisdiction eu 2>&1) || { echo "$OUT"; exit 1; }
  ID=$(printf '%s' "$OUT" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
  [ -n "$ID" ] || { echo "$OUT"; echo "Could not read database id"; exit 1; }
  sed -i '' "s/00000000-0000-0000-0000-000000000000/$ID/" wrangler.jsonc
  echo "database_id $ID written to wrangler.jsonc"
fi

npx wrangler d1 migrations apply skinmetrics-site-analytics --remote

# Deploy first so the secret attaches to an existing Worker.
npx wrangler deploy

echo "Choose a password for the private dashboard at /api/stats:"
npx wrangler secret put STATS_PASSWORD
echo
echo "Done."
echo "  Beacon endpoint: https://skinmetrics-site.contact-qsystems.workers.dev/api/e"
echo "  Dashboard:       https://skinmetrics-site.contact-qsystems.workers.dev/api/stats  (any user name + the password above)"
