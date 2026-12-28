#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
./ci/retry.sh docker compose pull --quiet npm
./ci/migration-order.sh
./dev npm ci --no-audit
./dev nx run-many -t check-types test build --output-style=static
./dev npm audit
