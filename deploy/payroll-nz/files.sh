set -eu
umask 077
. "$(dirname "$0")/../certificates.sh"

authorities=${AUTHORITIES:-/ca}
bundle=${BUNDLE:-/bundle}

for directory in postgres app migrator; do
  mkdir -p "$bundle/$directory"
  chmod 755 "$bundle/$directory"
done

also_named=payroll-postgres server_certificate postgres server-ca "$bundle/postgres/server.key" "$bundle/postgres/server.pem"
trust server-ca "$bundle/postgres/server-ca.pem"
trust server-ca "$bundle/app/database-ca.pem"
trust server-ca "$bundle/migrator/database-ca.pem"

for password in superuser migrator server sender; do
  [ -e "$bundle/postgres/$password.password" ] || new_secret "$bundle/postgres/$password.password"
done
[ -e "$bundle/app/database.password" ] || cp "$bundle/postgres/server.password" "$bundle/app/database.password"
[ -e "$bundle/migrator/database.password" ] || cp "$bundle/postgres/migrator.password" "$bundle/migrator/database.password"

[ -e "$bundle/tenant" ] || {
  cat /proc/sys/kernel/random/uuid > "$bundle/tenant.new"
  mv "$bundle/tenant.new" "$bundle/tenant"
}
chmod 444 "$bundle/tenant"

[ -e "$bundle/postgres/pg_hba.conf" ] || {
  cat > "$bundle/postgres/pg_hba.conf.new" <<'HBA'
local      all         all                  peer
hostnossl  all         all                  all  reject
hostssl    payroll_nz  payroll_nz_migrator  all  scram-sha-256
hostssl    payroll_nz  payroll_nz_server    all  scram-sha-256
HBA
  mv "$bundle/postgres/pg_hba.conf.new" "$bundle/postgres/pg_hba.conf"
}
grep -q payroll_nz_sender "$bundle/postgres/pg_hba.conf" ||
  echo 'hostssl    payroll_nz  payroll_nz_sender    all  scram-sha-256' >> "$bundle/postgres/pg_hba.conf"

own() {
  chown -R "$1:$1" "$bundle/$2"
  find "$bundle/$2" -type f \( -name '*.key' -o -name '*.secret' -o -name '*.password' \) -exec chmod 400 {} +
  find "$bundle/$2" -type f \( -name '*.pem' -o -name '*.conf' \) -exec chmod 444 {} +
}
joins_accounting=
if [ -e "$bundle/journal/accounting-core-ca.pem" ] || [ -e "$bundle/journal/accounting-server-ca.pem" ]; then
  for copied in accounting-core-ca accounting-server-ca; do
    [ -e "$bundle/journal/$copied.pem" ] || {
      echo "setup: journal/$copied.pem is missing: copy it from accounting's installation" >&2
      exit 1
    }
  done
  openssl x509 -in "$bundle/postgres/server.pem" -noout -checkhost payroll-postgres | grep -q 'does match' || {
    echo "setup: the database's certificate does not name payroll-postgres: bring the authorities back," \
      "remove postgres/server.pem and run setup again" >&2
    exit 1
  }
  chmod 755 "$bundle/journal"
  [ -e "$bundle/journal/core.secret" ] || new_secret "$bundle/journal/core.secret"
  [ -e "$bundle/journal/database.password" ] || cp "$bundle/postgres/sender.password" "$bundle/journal/database.password"
  [ -e "$bundle/journal/database-ca.pem" ] || cp "$bundle/postgres/server-ca.pem" "$bundle/journal/database-ca.pem"
  joins_accounting=1
fi

own 999 postgres
own 1000 app
own 1000 migrator
[ ! -d "$bundle/web" ] || {
  chmod 755 "$bundle/web"
  own 1000 web
}
[ -z "$joins_accounting" ] || {
  own 1000 journal
  cat >&2 <<CALLER
setup: the core of accounting's installation needs this caller in "callers" of its core/config.json:
{
      "name": "payroll",
      "secrets": ["$(digest "$bundle/journal/core.secret")"],
      "grants": [{ "target": "accounting", "tenants": ["$(cat "$bundle/tenant")"], "scopes": ["accounting.payroll"] }]
    }
CALLER
}
