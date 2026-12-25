#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
case "${GITHUB_EVENT_NAME:-}" in
  push) exit 0 ;;
  merge_group) base=$(jq -er .merge_group.base_sha "$GITHUB_EVENT_PATH") ;;
  *) base=main ;;
esac
git fetch --quiet --depth=1 origin "$base"
on_main=$(git ls-tree -r --name-only FETCH_HEAD -- apps)
here=$(git ls-files apps)
./dev node ci/migration-order.ts "$on_main" "$here"
