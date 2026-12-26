#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
. apps/web-e2e/unseen.sh
if [ "${GITHUB_EVENT_NAME:-}" = pull_request ] &&
  git fetch --quiet --no-tags --depth=1 origin main &&
  changed=$(git diff --name-only --no-renames FETCH_HEAD HEAD) &&
  printf '%s\n' "$changed" | no_path_reaches_a_browser; then
  echo "browser tests skipped: the change touches nothing that a browser sees"
  exit 0
fi
[ "${CI:-}" != true ] || chmod -R go-rwx apps/accounting/src apps/accounting/migrations proto
E2E_ONLY=accounting ./dev e2e
