#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
docker build -f apps/connection-test/Dockerfile .
docker build -f apps/accounting/Dockerfile .
