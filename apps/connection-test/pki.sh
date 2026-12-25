set -eu

authority() {
  openssl genpkey -quiet -algorithm "$2" -out "/ca/$1.key" $3
  openssl req -x509 -key "/ca/$1.key" -days 2 -subj "/CN=$1" \
    -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign -out "/ca/$1.pem"
}

leaf() {
  name=$1 ca=$2 usage=$3 host=$4 dir=$5 algorithm=$6
  shift 6
  openssl genpkey -quiet -algorithm "$algorithm" -out "$dir/$name.key" "$@"
  openssl req -new -key "$dir/$name.key" -subj "/CN=$name" -out "/ca/$name.csr"
  printf 'keyUsage=digitalSignature\nextendedKeyUsage=%s\nsubjectAltName=DNS:%s\n' "$usage" "$host" > "/ca/$name.ext"
  openssl x509 -req -in "/ca/$name.csr" -CA "/ca/$ca.pem" -CAkey "/ca/$ca.key" -CAcreateserial \
    -days 2 -extfile "/ca/$name.ext" -out "$dir/$name.pem" 2>/dev/null
}

secret() {
  openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' > "$1"
}

certificates() {
  seed='-provparam ml-dsa.output_formats=seed-only'
  for ca in core-ca server-ca caller-ca; do
    authority "$ca" ML-DSA-87 ""
  done
  leaf core core-ca serverAuth core /core ML-DSA-87 $seed
  leaf ledger server-ca serverAuth ledger /ledger ML-DSA-87
  leaf client caller-ca clientAuth client /client ML-DSA-87
  leaf accounting server-ca serverAuth localhost /client ML-DSA-87
  openssl genpkey -quiet -algorithm ML-DSA-87 $seed -out /core/signing.key
  cp /ca/core-ca.pem /ca/caller-ca.pem /core/
  cp /ca/core-ca.pem /ca/caller-ca.pem /ledger/
  cp /ca/server-ca.pem /ledger/
  cp /ca/core-ca.pem /ca/server-ca.pem /ca/caller-ca.pem /client/
  secret /ledger/core.secret
  secret /client/core.secret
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
