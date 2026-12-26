set -eu

. /certificates.sh

keys() {
  new_key /client/accounting-feed.key
  issue /client/accounting-feed.key /client/accounting-feed.pem /ca server-ca serverAuth accounting-feed 2
  new_secret /client/payroll.secret
  chmod 644 /client/accounting-feed.pem
  chmod 600 /client/accounting-feed.key /client/payroll.secret
  chown 1000:1000 /client/accounting-feed.pem /client/accounting-feed.key /client/payroll.secret
}

configure() {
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
      "scopes": ["ledger.read", "ledger.post", "ledger.accounts", "ledger.ledgers"]
    },
    {
      "name": "accounting",
      "address": "accounting-feed:8443",
      "registeredBy": "accounting-secret",
      "scopes": ["accounting.payroll"]
    }
  ],
  "callers": [
    { "name": "ledger-service", "secrets": ["$LEDGER_DIGEST"] },
    {
      "name": "accounting-secret",
      "secrets": ["$CLIENT_DIGEST"],
      "grants": [{ "target": "ledger", "tenants": ["$TENANT"], "scopes": [$CLIENT_SCOPES] }]
    },
    {
      "name": "payroll-secret",
      "secrets": ["$PAYROLL_DIGEST"],
      "grants": [{ "target": "accounting", "tenants": ["$TENANT"], "scopes": ["accounting.payroll"] }]
    }
  ]
}
CONFIG
}

"$1"
