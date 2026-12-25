harness=$root/apps/connection-test
sources=$(mktemp -d)

export CORE_SOURCE="$sources/core" LEDGER_SOURCE="$sources/ledger"
compose() {
  docker compose -p "$project" -f "$harness/compose.yaml" ${override:+-f "$override"} "$@"
}
cleanup() {
  compose down --volumes --remove-orphans > /dev/null 2>&1 || true
  rm -rf "$sources"
}
trap cleanup EXIT

fetch() {
  mkdir "$3"
  git -C "$1" archive "$2" | tar -x -C "$3"
  echo "$4 at $(git -C "$1" rev-parse --short "$2")"
}

from_client() {
  compose run --rm -T --entrypoint cat pki "$1"
}
core_tool() {
  compose run --rm -T --no-deps core "$1"
}

prepare() {
  fetch "${CORE_REPO:-$root/../core}" "${CORE_REF:-main}" "$CORE_SOURCE" core
  fetch "${LEDGER_REPO:-$root/../ledger}" "${LEDGER_REF:-main}" "$LEDGER_SOURCE" ledger

  compose build --quiet
  compose run --rm -T pki certificates

  LEDGER_DIGEST=$(from_client /ledger/core.secret | core_tool secret-digest)
  CLIENT_DIGEST=$(from_client /client/core.secret | core_tool secret-digest)
  CLIENT_THUMBPRINT=$(from_client /client/client.pem | core_tool thumbprint)
  export LEDGER_DIGEST CLIENT_DIGEST CLIENT_THUMBPRINT
  compose run --rm -T pki configure

  compose run --rm -T migrate
  compose up --detach core ledger
}
