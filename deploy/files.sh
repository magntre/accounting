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

core_config() {
  digest=$(printf %s "$(cat "$bundle/ledger/core.secret")" | openssl dgst -sha384 -binary |
    openssl base64 -A | tr '+/' '-_' | tr -d '=\n')
  case $digest in
    *[!A-Za-z0-9_-]* | '') echo "setup: the digest of the ledger's secret is not one" >&2; exit 1 ;;
  esac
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
    }
  ],
  "callers": [{ "name": "ledger-service", "secrets": ["$digest"] }]
}
CONFIG
}

for directory in core ledger migrator postgres; do
  mkdir -p "$bundle/$directory"
  chmod 755 "$bundle/$directory"
done

server_certificate core core-ca "$bundle/core/server.key" "$bundle/core/server.pem" $seed_only
server_certificate ledger server-ca "$bundle/ledger/server.key" "$bundle/ledger/server.pem"
server_certificate postgres server-ca "$bundle/postgres/server.key" "$bundle/postgres/server.pem"
[ -e "$bundle/core/signing.key" ] || new_key "$bundle/core/signing.key" $seed_only

trust caller-ca "$bundle/core/caller-ca.pem"
trust caller-ca "$bundle/ledger/caller-ca.pem"
trust core-ca "$bundle/ledger/core-ca.pem"
trust server-ca "$bundle/ledger/server-ca.pem"
trust server-ca "$bundle/ledger/database-ca.pem"
trust server-ca "$bundle/migrator/database-ca.pem"

[ -e "$bundle/ledger/core.secret" ] || new_secret "$bundle/ledger/core.secret"
for password in superuser migrator server; do
  [ -e "$bundle/postgres/$password.password" ] || new_secret "$bundle/postgres/$password.password"
done
password_file "$bundle/migrator/migrator.pgpass" magntre_migrator "$bundle/postgres/migrator.password"
password_file "$bundle/ledger/server.pgpass" magntre_server "$bundle/postgres/server.password"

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
