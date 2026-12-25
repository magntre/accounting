#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
docker build -f apps/connection-test/Dockerfile .
