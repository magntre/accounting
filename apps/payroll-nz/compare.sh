#!/bin/sh
set -eu

fail() {
  echo "compare: $1" >&2
  exit 2
}

[ $# -eq 1 ] && [ -d "$1" ] || fail "give one folder of CSV files that is outside every repository"
data=$(cd "$1" && pwd -P)
root=$(cd "$(dirname "$0")/../.." && pwd -P)

parent=$data
while [ "$parent" != / ]; do
  [ ! -e "$parent/.git" ] || fail "that folder is inside a repository: move the files out of it"
  parent=$(dirname "$parent")
done

image=$(sed -n 's/^ *image: \(node:.*\)$/\1/p' "$root/compose.yaml")
[ -n "$image" ] || fail "no Node image found in compose.yaml"

exec docker run --rm --network none --read-only \
  -v "$root/apps/payroll-nz:/work/apps/payroll-nz:ro" \
  -v "$root/libs/payroll-nz:/work/libs/payroll-nz:ro" \
  -v "$root/package.json:/work/package.json:ro" \
  -v "$data:/data:ro" \
  -w /work --entrypoint node "$image" apps/payroll-nz/src/compare-main.ts /data
