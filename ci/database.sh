#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
trap 'docker compose rm --stop --force --volumes postgres >/dev/null' EXIT
./ci/retry.sh docker compose pull --quiet npm postgres
docker compose run --rm --no-deps npm ci
docker compose run --rm node-db --test "apps/accounting/test/database/*.test.ts" "apps/payroll-nz/test/database/*.test.ts" "apps/payments/test/database/*.test.ts" "apps/ird-nz/test/database/*.test.ts"
