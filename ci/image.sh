#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
context=$(mktemp -d)
trap 'rm -rf "$context"' EXIT
git ls-files -z | tar -c --null -T - | tar -x -C "$context"
chmod -R go-rwx "$context"
docker build -t magntre-connection-test -f "$context/apps/connection-test/Dockerfile" "$context"
docker run --rm --network none --entrypoint sh magntre-connection-test \
  -c '! find . -path ./node_modules -prune -o ! -readable -print | grep .'
