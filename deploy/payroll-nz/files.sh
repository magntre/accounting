set -eu
umask 077
. "$(dirname "$0")/../certificates.sh"

authorities=${AUTHORITIES:-/ca}
bundle=${BUNDLE:-/bundle}

for directory in postgres app migrator; do
  mkdir -p "$bundle/$directory"
  chmod 755 "$bundle/$directory"
done

server_certificate postgres server-ca "$bundle/postgres/server.key" "$bundle/postgres/server.pem"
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
own 999 postgres
own 1000 app
own 1000 migrator
[ ! -d "$bundle/web" ] || {
  chmod 755 "$bundle/web"
  own 1000 web
}
