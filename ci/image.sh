#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
docker build -f apps/connection-test/Dockerfile .
docker build -t accounting:ci -f apps/accounting/Dockerfile .
docker run --rm --network none --entrypoint ls accounting:ci \
  dist/libs/platform/proto/token.proto dist/libs/ledger/proto/ledger.proto
docker run --rm --network none --entrypoint sh accounting:ci -c 'ls "$ACCOUNTING_WEB_ROOT/index.html"'
