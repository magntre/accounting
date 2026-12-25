#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
./dev npm ci
./dev nx run-many -t typecheck test build
./dev npm audit
