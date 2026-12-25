#!/bin/sh
set -eu

root=$(cd "$(dirname "$0")/../.." && pwd)
project=accounting-connection-test
override=
. "$root/apps/connection-test/harness.sh"

prepare
if ! compose run --rm -T client; then
  compose logs --tail 40 core ledger >&2
  exit 1
fi
