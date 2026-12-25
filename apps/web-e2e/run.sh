#!/bin/sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
staging=$(mktemp -d)
mkdir "$staging/logs" "$staging/kept"
project="accounting-e2e-$$-$(basename "$staging" | tr -dc 'a-z0-9')"

checkout=$(printf %s "$root" | cksum | cut -d " " -f 1)
export E2E_STAGING="$staging" E2E_IMAGE="accounting-web-e2e:$checkout"
compose() {
  docker compose -p "$project" -f "$here/compose.yaml" "$@"
}
cleanup() {
  compose down --volumes --remove-orphans > /dev/null 2>&1 || echo "left in Docker: compose project $project" >&2
  rm -rf "$staging"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

dirty=$(git -C "$root" status --porcelain)
echo "accounting at $(git -C "$root" rev-parse --short HEAD)${dirty:+ with uncommitted changes}"

compose build --quiet browser
tests=0
if compose up --detach --wait --quiet-pull pages; then
  compose run --rm -T browser "$@" || tests=$?
else
  tests=$?
  compose logs --no-color pages >&2 || true
fi
if [ "$tests" -ne 0 ]; then
  compose logs --no-color pages > "$staging/logs/services.log" 2>&1 || true
fi

swept=0
compose run --rm -T --no-deps --user "$(id -u):$(id -g)" sweep node apps/web-e2e/src/sweep.ts /keys /kept /results /logs || swept=$?

compose down --volumes --remove-orphans > /dev/null 2>&1 || true
rm -rf "$root/test-results"
if [ -n "$(ls -A "$staging/kept")" ]; then
  mv "$staging/kept" "$root/test-results"
  echo "kept in test-results/"
fi

[ "$tests" -eq 0 ] || exit "$tests"
exit "$swept"
