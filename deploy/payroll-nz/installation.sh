export PAYROLL_HOME="${PAYROLL_HOME:-/etc/magntre-payroll}"
export PAYROLL_CA="${PAYROLL_CA:-$PAYROLL_HOME/ca}"
project="${PAYROLL_PROJECT:-magntre-payroll}"
export PAYROLL_NZ_IMAGE="magntre-payroll-nz:$project"
web="$PAYROLL_HOME/web.env"

compose() {
  [ ! -f "$PAYROLL_HOME/tenant" ] || export PAYROLL_TENANT="$(cat "$PAYROLL_HOME/tenant")"
  [ ! -f "$web" ] || set -- --env-file "$web" "$@"
  docker compose -p "$project" -f "$here/compose.yaml" "$@"
}
