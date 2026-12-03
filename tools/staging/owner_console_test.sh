#!/bin/sh
# Fresh synthetic staging-labelled SQLite DB. Never use real account or DB credentials.
set -eu
umask 077
src=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/app/bootstrap/cache" "$tmp/app/storage/framework/views" "$tmp/app/storage/framework/cache/data" "$tmp/app/storage/framework/sessions" "$tmp/app/storage/logs"
for item in app artisan composer.json config database/migrations routes resources lang tools; do
    mkdir -p "$tmp/app/$(dirname "$item")"
    cp -R "$src/$item" "$tmp/app/$item"
done
cp "$src"/bootstrap/*.php "$tmp/app/bootstrap/"
ln -s "$src/vendor" "$tmp/app/vendor"
cd "$tmp/app"
env -i PATH="$PATH" TMPDIR="$tmp" HOME="$tmp" APP_BASE_PATH="$tmp/app" python3 tools/test_owner_tty.py
