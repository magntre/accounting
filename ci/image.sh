#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
git ls-files -z | tar -c --null -T - | tar -x -C "$context"
chmod -R go-rwx "$context"
./ci/retry.sh docker build -t magntre-connection-test -f "$context/apps/connection-test/Dockerfile" "$context"
docker run --rm --network none --entrypoint sh magntre-connection-test \
  -c '! find . -path ./node_modules -prune -o ! -readable -print | grep .'
./ci/retry.sh docker build -t magntre-payroll-nz -f "$context/apps/payroll-nz/Dockerfile" "$context"
docker run --rm --network none --entrypoint sh magntre-payroll-nz \
  -c '! find . ! -readable -print | grep .'
said=$(docker run --rm --network none magntre-payroll-nz 2>&1) && status=0 || status=$?
printf '%s\n' "$said"
[ "$status" = 2 ]
printf '%s\n' "$said" | grep -q '^usage: payroll-nz'
E2E_ONLY=payroll ./dev e2e
