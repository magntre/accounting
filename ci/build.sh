#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
./ci/migration-order.sh
./ci/retry.sh docker compose pull --quiet npm
./dev npm ci --no-audit
./dev nx run-many -t check-types test build
./dev npm audit
