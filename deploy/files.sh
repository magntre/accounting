set -eu
umask 077
. "$(dirname "$0")/certificates.sh"

authorities=${AUTHORITIES:-/ca}
bundle=${BUNDLE:-/bundle}
seed_only='-provparam ml-dsa.output_formats=seed-only'

authority() {
  [ -e "$authorities/$1.key" ] || {
    if [ -n "$(find "$bundle" -name "$1.pem")" ]; then
      echo "setup: the key of $1 is not here; bring the authorities back to issue what is missing" >&2
      exit 1
    fi
    new_key "$authorities/$1.key"
  }
  [ -e "$authorities/$1.pem" ] || self_sign "$authorities" "$1" 1095
}

trust() {
  [ -e "$2" ] && return
  authority "$1"
  cp "$authorities/$1.pem" "$2.new"
  mv "$2.new" "$2"
}

server_certificate() {
  host=$1 ca=$2 key=$3 certificate=$4
  shift 4
  [ -e "$certificate" ] && return
  authority "$ca"
  [ -e "$key" ] || new_key "$key" "$@"
  issue "$key" "$certificate" "$authorities" "$ca" serverAuth "$host" 397
}

password_file() {
  [ -e "$1" ] && return
  printf 'postgres:5432:ledger:%s:%s\n' "$2" "$(cat "$3")" > "$1.new"
  mv "$1.new" "$1"
}

digest() {
  value=$(printf %s "$(cat "$1")" | openssl dgst -sha384 -binary |
    openssl base64 -A | tr '+/' '-_' | tr -d '=\n')
  case $value in
    *[!A-Za-z0-9_-]* | '') echo "setup: the digest of $1 is not one" >&2; exit 1 ;;
  esac
  printf %s "$value"
}

accounting_caller() {
  secret=$(digest "$bundle/accounting/core.secret")
  tenant=$(cat "$bundle/tenant")
  cat <<CALLER
{
      "name": "accounting",
      "secrets": ["$secret"],
      "grants": [
        {
          "target": "ledger",
          "tenants": ["$tenant"],
          "scopes": ["ledger.read", "ledger.post", "ledger.accounts", "ledger.ledgers"]
        }
      ]
    }
CALLER
}

web_caller() {
  secret=$(digest "$bundle/accounting/web.core.secret")
  tenant=$(cat "$bundle/tenant")
  cat <<CALLER
{
      "name": "accounting-web",
      "secrets": ["$secret"],
      "grants": [{ "target": "ledger", "tenants": ["$tenant"], "scopes": ["ledger.read"] }]
    }
CALLER
}

accounting_target() {
  cat <<TARGET
{
      "name": "accounting",
      "address": "accounting-feed:8443",
      "registeredBy": "accounting",
      "scopes": ["accounting.bank_lines", "accounting.invoices", "accounting.payroll"]
    }
TARGET
}

core_config() {
  ledger=$(digest "$bundle/ledger/core.secret")
  accounting=$(accounting_caller)
  web=$(web_caller)
  target=$(accounting_target)
  cat <<CONFIG
{
  "issuer": "magntre-core",
  "server": {
    "listen": "0.0.0.0:8443",
    "certificate": "/etc/magntre-core/server.pem",
    "key": "/etc/magntre-core/server.key",
    "callerCAs": "/etc/magntre-core/caller-ca.pem",
    "signingKey": "/etc/magntre-core/signing.key"
  },
  "targets": [
    {
      "name": "ledger",
      "address": "ledger:8443",
      "registeredBy": "ledger-service",
      "scopes": ["ledger.read", "ledger.post", "ledger.accounts", "ledger.ledgers", "ledger.lock"],
      "certificateOnly": ["ledger.lock"],
      "separate": [{ "scopes": ["ledger.lock"], "from": ["ledger.post"] }]
    },
    $target
  ],
  "callers": [
    { "name": "ledger-service", "secrets": ["$ledger"] },
    $accounting,
    $web
  ]
}
CONFIG
}

for directory in core ledger migrator postgres accounting accounting-migrator; do
  mkdir -p "$bundle/$directory"
  chmod 755 "$bundle/$directory"
done

server_certificate core core-ca "$bundle/core/server.key" "$bundle/core/server.pem" $seed_only
server_certificate ledger server-ca "$bundle/ledger/server.key" "$bundle/ledger/server.pem"
server_certificate postgres server-ca "$bundle/postgres/server.key" "$bundle/postgres/server.pem"
server_certificate accounting-feed server-ca "$bundle/accounting/server.key" "$bundle/accounting/server.pem"
[ -e "$bundle/core/signing.key" ] || new_key "$bundle/core/signing.key" $seed_only

trust caller-ca "$bundle/core/caller-ca.pem"
trust caller-ca "$bundle/ledger/caller-ca.pem"
trust core-ca "$bundle/ledger/core-ca.pem"
trust server-ca "$bundle/ledger/server-ca.pem"
trust server-ca "$bundle/ledger/database-ca.pem"
trust server-ca "$bundle/migrator/database-ca.pem"
trust core-ca "$bundle/accounting/core-ca.pem"
trust server-ca "$bundle/accounting/server-ca.pem"
trust server-ca "$bundle/accounting/database-ca.pem"
trust caller-ca "$bundle/accounting/caller-ca.pem"
trust server-ca "$bundle/accounting-migrator/database-ca.pem"

for caller in ledger accounting; do
  [ -e "$bundle/$caller/core.secret" ] || new_secret "$bundle/$caller/core.secret"
done
[ -e "$bundle/accounting/web.core.secret" ] || new_secret "$bundle/accounting/web.core.secret"
[ -e "$bundle/accounting/authenticator.secret" ] || {
  name=$(openssl rand -hex 4)
  key=$(openssl rand -base64 32)
  printf 'k-%s %s\n' "$name" "$key" > "$bundle/accounting/authenticator.secret.new"
  mv "$bundle/accounting/authenticator.secret.new" "$bundle/accounting/authenticator.secret"
}
for password in superuser migrator server accounting_migrator accounting_server; do
  [ -e "$bundle/postgres/$password.password" ] || new_secret "$bundle/postgres/$password.password"
done
password_file "$bundle/migrator/migrator.pgpass" magntre_migrator "$bundle/postgres/migrator.password"
password_file "$bundle/ledger/server.pgpass" magntre_server "$bundle/postgres/server.password"

copy() {
  [ -e "$2" ] && return
  cp "$1" "$2.new"
  mv "$2.new" "$2"
}
copy "$bundle/postgres/accounting_server.password" "$bundle/accounting/database.password"
copy "$bundle/postgres/accounting_migrator.password" "$bundle/accounting-migrator/database.password"

[ -e "$bundle/tenant" ] || {
  cat /proc/sys/kernel/random/uuid > "$bundle/tenant.new"
  mv "$bundle/tenant.new" "$bundle/tenant"
}
chmod 444 "$bundle/tenant"

[ -e "$bundle/core/config.json" ] || {
  core_config > "$bundle/core/config.json.new"
  mv "$bundle/core/config.json.new" "$bundle/core/config.json"
}
[ -e "$bundle/postgres/pg_hba.conf" ] || {
  cat > "$bundle/postgres/pg_hba.conf.new" <<'HBA'
local      all     all               peer
hostnossl  all     all               all  reject
hostssl    ledger  magntre_migrator  all  scram-sha-256
hostssl    ledger  magntre_server    all  scram-sha-256
HBA
  mv "$bundle/postgres/pg_hba.conf.new" "$bundle/postgres/pg_hba.conf"
}
for role in accounting_migrator accounting_server; do
  grep -q "^hostssl  *accounting  *$role " "$bundle/postgres/pg_hba.conf" ||
    printf 'hostssl    accounting  %-19s  all  scram-sha-256\n' "$role" >> "$bundle/postgres/pg_hba.conf"
done

own() {
  chown -R "$1:$1" "$bundle/$2"
  find "$bundle/$2" -type f \( -name '*.key' -o -name '*.secret' -o -name '*.pgpass' -o -name '*.password' \) \
    -exec chmod 400 {} +
  find "$bundle/$2" -type f \( -name '*.pem' -o -name '*.json' -o -name '*.conf' \) -exec chmod 444 {} +
}
own 65532 core
own 1654 ledger
own 1654 migrator
own 999 postgres
own 1000 accounting
own 1000 accounting-migrator
[ ! -d "$bundle/web" ] || {
  chmod 755 "$bundle/web"
  own 1000 web
}

missing=0
grep -q "\"$(digest "$bundle/accounting/core.secret")\"" "$bundle/core/config.json" || {
  echo "setup: add this caller to \"callers\" in core/config.json and run setup again:" >&2
  accounting_caller >&2
  missing=1
}
grep -q '"accounting\.payroll"' "$bundle/core/config.json" || {
  echo "setup: add this target to \"targets\" in core/config.json, in place of any for accounting, and run setup again:" >&2
  accounting_target >&2
  missing=1
}
grep -q "\"$(digest "$bundle/accounting/web.core.secret")\"" "$bundle/core/config.json" || {
  echo "setup: add this caller, for the web server, to \"callers\" in core/config.json and run setup again:" >&2
  web_caller >&2
  missing=1
}
exit "$missing"
