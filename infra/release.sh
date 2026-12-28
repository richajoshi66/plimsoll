#!/usr/bin/env bash
# Releases one version: the database first, then the API, then the web app that uses it.
#
#   infra/release.sh production | preview
#
# From the environment: PLIMSOLL_OWNER_URL, VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_API_PROJECT_ID and
# VERCEL_WEB_PROJECT_ID. A preview also needs PLIMSOLL_APP_URL; production has its secrets in
# Vercel, put there by Terraform. Prints the address of the web app as its last line.
set -euo pipefail
cd "$(dirname "$0")/.."

target=${1:-}
flags=() api_env=() web_env=()
case "$target" in
  production) flags=(--prod) ;;
  # A key that lives as long as this preview. Webhooks made in it cannot be mistaken for real ones.
  preview) api_env=(--env "DATABASE_URL=$PLIMSOLL_APP_URL" --env "PLIMSOLL_WEBHOOK_KEY=$(openssl rand -base64 32)") ;;
  *) echo "usage: release.sh production | preview" >&2 && exit 2 ;;
esac

# Reads VERCEL_TOKEN from the environment, so the token is in no command line.
vercel() { pnpm --silent dlx vercel@69.10.0 "$@"; }

# First: the version still running must work with the new schema until it is replaced.
node apps/api/scripts/database.ts migrate >&2

pnpm --silent --filter @plimsoll/api build >&2
api_url=$(VERCEL_PROJECT_ID=$VERCEL_API_PROJECT_ID \
  vercel deploy --cwd apps/api --prebuilt --yes "${flags[@]}" "${api_env[@]}")
[[ $api_url == https://* ]] || { echo "the API was not released: $api_url" >&2 && exit 1; }
# This also shows that the API reaches its database, as the right role.
curl --fail --silent --show-error --retry 5 --retry-all-errors "$api_url/v1/health" >&2

export VERCEL_PROJECT_ID=$VERCEL_WEB_PROJECT_ID
[ "$target" = preview ] && web_env=(--env "PLIMSOLL_API_URL=$api_url")
vercel pull --yes --environment="$target" >&2
vercel build --yes "${flags[@]}" >&2
vercel deploy --prebuilt --yes "${flags[@]}" "${web_env[@]}"
