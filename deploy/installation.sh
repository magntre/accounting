export MAGNTRE_HOME="${MAGNTRE_HOME:-/etc/magntre}"
export MAGNTRE_CA="${MAGNTRE_CA:-$MAGNTRE_HOME/ca}"
images="$MAGNTRE_HOME/images.env"
web="$MAGNTRE_HOME/web.env"

compose() {
  [ ! -f "$web" ] || set -- --env-file "$web" "$@"
  docker compose -p "${MAGNTRE_PROJECT:-magntre}" --env-file "$images" -f "$here/compose.yaml" "$@"
}
