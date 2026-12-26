#!/bin/sh
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd)
"$root/apps/web-e2e/run.sh" --config apps/web-e2e/pictures.config.ts "$@"
ls "$root"/test-results/pictures/*.png > /dev/null 2>&1 || { echo "no pictures were made" >&2; exit 1; }
mkdir -p "$root/docs/guide/pictures"
[ $# -gt 0 ] || rm -f "$root"/docs/guide/pictures/*.png
cp "$root"/test-results/pictures/*.png "$root/docs/guide/pictures/"
rm -rf "$root/test-results"
echo "pictures written to docs/guide/pictures/"
