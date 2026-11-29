#!/usr/bin/env bash
# Manual deploy to Railway, allowed only for exactly what's on origin/main.
# Normal deploys happen automatically (.github/workflows/cd.yml); use this only
# if CD is unavailable. Never run a bare `railway up` from a working copy.
set -euo pipefail

fail() { echo "deploy refused: $*" >&2; exit 1; }

branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = "main" ] || fail "you're on '$branch'; switch to main"
[ -z "$(git status --porcelain)" ] || fail "there are uncommitted changes"
git fetch --quiet origin main
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] ||
  fail "local main doesn't match origin/main; pull or push first"

git rev-parse HEAD > .release
trap 'rm -f .release' EXIT
echo "Deploying $(git rev-parse --short HEAD) (origin/main) to Railway..."
railway up --ci --service cleartube
