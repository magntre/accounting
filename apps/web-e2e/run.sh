#!/bin/sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
staging=$(mktemp -d)
mkdir "$staging/logs" "$staging/kept"
project="accounting-e2e-$$-$(basename "$staging" | tr -dc 'a-z0-9')"

checkout=$(printf %s "$root" | cksum | cut -d " " -f 1)
export E2E_STAGING="$staging" E2E_CHECKOUT="$root" E2E_IMAGE="accounting-web-e2e:$checkout"
export E2E_APP_IMAGE="accounting-e2e-app:$checkout"
export E2E_PAYROLL_IMAGE="accounting-e2e-payroll:$checkout"
case ${E2E_ONLY:-} in
  '') apps='accounting payroll' ;;
  accounting)
    apps=accounting
    set -- --project=laptop-light --project=phone-light "$@"
    ;;
  payroll)
    apps=payroll
    set -- --project=payroll "$@"
    ;;
  *)
    echo "E2E_ONLY is accounting or payroll" >&2
    exit 2
    ;;
esac

pulling=
compose() {
  docker compose -p "$project" -f "$here/compose.yaml" "$@"
}
cleanup() {
  [ -z "$pulling" ] || kill "$pulling" 2>/dev/null || true
  compose down --volumes --remove-orphans > /dev/null 2>&1 || echo "left in Docker: compose project $project" >&2
  rm -rf "$staging"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

dirty=$(git -C "$root" status --porcelain)
echo "accounting at $(git -C "$root" rev-parse --short HEAD)${dirty:+ with uncommitted changes}"

docker compose -p "$project" -f "$here/compose.yaml" pull --quiet database &
pulling=$!
if [ -n "${CI:-}" ]; then
  "$root/ci/retry.sh" docker compose -p "$project" -f "$here/compose.yaml" --progress plain build browser $apps
else
  compose build --quiet browser $apps
fi
replaced=$(docker image ls --quiet --filter dangling=true --filter "label=accounting.e2e.checkout=$root")
[ -z "$replaced" ] || docker image rm $replaced > /dev/null 2>&1 || true
wait "$pulling" || "$root/ci/retry.sh" docker compose -p "$project" -f "$here/compose.yaml" pull --quiet database
pulling=
if [ "$apps" != payroll ]; then
  docker run --rm --network none --entrypoint ls "$E2E_APP_IMAGE" \
    dist/libs/platform/proto/token.proto dist/libs/ledger/proto/ledger.proto
  docker run --rm --network none --entrypoint sh "$E2E_APP_IMAGE" -c \
    'ls "$ACCOUNTING_WEB_ROOT/index.html" && found=$(find /app -path "*/apps/accounting/test" -o -path "*/libs/signin/test") && echo "test paths in the image: ${found:-none}" && test -z "$found"'
fi
tests=0
if compose up --detach --wait --quiet-pull pages $apps; then
  compose run --rm -T browser "$@" || tests=$?
else
  tests=$?
  compose logs --no-color >&2 || true
fi
if [ "$tests" -ne 0 ]; then
  compose logs --no-color > "$staging/logs/services.log" 2>&1 || true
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
