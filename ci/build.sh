#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
./ci/migration-order.sh
./dev npm ci --no-audit
./dev nx run-many -t check-types test build
./dev npm audit
