#!/bin/sh
# Container entrypoint. Some hosts (e.g. Railway) mount volumes owned by root,
# which the unprivileged app user can't write. When started as root, give the
# database directory to `node`, then drop privileges for good before the app
# runs. The app itself never runs as root.
set -eu
if [ "$(id -u)" = "0" ]; then
  data_dir=$(dirname "${DATABASE_PATH:-/data/cleartube.db}")
  mkdir -p "$data_dir"
  chown -R node:node "$data_dir"
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi
exec "$@"
