set -eu

. /certificates.sh

authority() {
  new_key "/ca/$1.key"
  self_sign /ca "$1" 2
}

leaf() {
  key=$1 ca=$2 usage=$3 host=$4 dir=$5
  shift 5
  new_key "$dir/$key.key" "$@"
  issue "$dir/$key.key" "$dir/$key.pem" /ca "$ca" "$usage" "$host" 2
}

certificates() {
  seed='-provparam ml-dsa.output_formats=seed-only'
  for ca in core-ca server-ca caller-ca; do
    authority "$ca"
  done
  leaf core core-ca serverAuth core /core $seed
  leaf ledger server-ca serverAuth ledger /ledger
  leaf client caller-ca clientAuth client /client
  leaf accounting server-ca serverAuth localhost /client
  new_key /core/signing.key $seed
  cp /ca/core-ca.pem /ca/caller-ca.pem /core/
  cp /ca/core-ca.pem /ca/caller-ca.pem /ledger/
  cp /ca/server-ca.pem /ledger/
  cp /ca/core-ca.pem /ca/server-ca.pem /ca/caller-ca.pem /client/
  new_secret /ledger/core.secret
  new_secret /client/core.secret
}

configure() {
  scopes=${CLIENT_SCOPES:-'"ledger.ledgers", "ledger.accounts"'}
  cat > /core/config.json <<CONFIG
{
  "issuer": "core.example",
  "server": {
    "listen": "0.0.0.0:8443",
    "certificate": "/etc/magntre-core/core.pem",
    "key": "/etc/magntre-core/core.key",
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
    {
      "name": "accounting",
      "address": "localhost:9443",
      "registeredBy": "accounting-secret",
      "scopes": ["accounting.probe"]
    }
  ],
  "callers": [
    { "name": "ledger-service", "secrets": ["$LEDGER_DIGEST"] },
    {
      "name": "accounting-secret",
      "secrets": ["$CLIENT_DIGEST"],
      "grants": [
        { "target": "ledger", "tenants": ["$TENANT"], "scopes": [$scopes] },
        { "target": "accounting", "tenants": ["$TENANT"], "scopes": ["accounting.probe"] }
      ]
    },
    {
      "name": "accounting-certificate",
      "certificates": ["$CLIENT_THUMBPRINT"],
      "grants": [{ "target": "ledger", "tenants": ["$TENANT"], "scopes": ["ledger.ledgers"] }]
    }
  ]
}
CONFIG
  chmod 644 /core/config.json /core/*.pem /ledger/*.pem
  chmod 600 /core/*.key /ledger/*.key /ledger/core.secret /client/*.key /client/core.secret
  chmod 755 /core /ledger
  chown -R 65532:65532 /core
  chown -R 1654:1654 /ledger
  chown -R 1000:1000 /client
}

"$1"
