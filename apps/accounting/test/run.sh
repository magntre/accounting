#!/bin/sh
set -eu

root=$(cd "$(dirname "$0")/../../.." && pwd)
project=accounting-end-to-end
override=$root/apps/accounting/test/compose.yaml
export CLIENT_SCOPES='"ledger.ledgers", "ledger.accounts", "ledger.post", "ledger.read"'
. "$root/apps/connection-test/harness.sh"
tenant=3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f

fail() {
  echo "FAILED: $1" >&2
  printf '%s\n' "${said:-}" >&2
  compose logs --tail 40 core ledger >&2
  exit 1
}
query() {
  compose exec -T postgres psql -U postgres -d "$1" -v ON_ERROR_STOP=1 -qAt -F ' ' -c "$2"
}
accounting() {
  compose run --rm -T accounting "$@" --tenant "$tenant"
}
expect() {
  wanted=$1 text=$2
  shift 2
  code=0
  said=$(accounting "$@" 2>&1) || code=$?
  [ "$code" = "$wanted" ] || fail "$* ended $code, not $wanted"
  printf '%s' "$said" | grep -q -- "$text" || fail "$* did not say: $text"
  echo "ok: $* -> $text"
}
fresh_database() {
  query postgres 'DROP DATABASE IF EXISTS accounting WITH (FORCE)'
  query postgres 'CREATE DATABASE accounting OWNER accounting_migrator'
  MIGRATOR_DATABASE=postgres://accounting_migrator@postgres:5432/accounting \
    compose run --rm -T accounting migrate
  said=
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    said=$(accounting setup --country NZ --currency NZD --time-zone Pacific/Auckland 2>&1 < /dev/null) && break
    sleep 1
  done
  printf '%s' "$said" | grep -q 'books are' || fail setup
  printf 'code,name,type\n100,Bank,asset\n200,Payable,liability\n' | expect 0 '2 added' accounts import
}
opening() {
  printf 'code,debit,credit\n100,%s,\n200,,400.00\n' "$1"
}

prepare
fresh_database

compose stop ledger > /dev/null
opening 1500.00 | expect 1 'acc:opening/1 2026-04-01 pending' \
  opening-balances --date 2026-04-01 --book --difference=1100.00
compose start ledger > /dev/null
for _ in 1 2 3 4 5 6 7 8 9 10; do
  said=$(accounting outbox deliver 2>&1) && break
  sleep 1
done
printf '%s' "$said" | grep -q 'acc:opening/1 2026-04-01 booked' || fail 'delivery after the ledger came back'
entry=$(query accounting 'SELECT entry_id FROM postings')

expect 0 'is in the ledger' outbox verify
opening 1500.00 | expect 0 "booked $entry" opening-balances --date 2026-04-01 --book --difference=1100.00

query accounting 'SELECT code, ledger_account_id FROM accounts' > "$sources/accounts"
query ledger 'SELECT account_id, sum(CASE side WHEN 1 THEN amount ELSE -amount END) FROM lines GROUP BY 1' \
  > "$sources/balances"
balances=$(while read -r code account; do
  awk -v code="$code" -v account="$account" '$1 == account { print code, $2 }' "$sources/balances"
done < "$sources/accounts" | sort)
[ "$balances" = "$(printf '100 150000\n200 -40000\nOPENING -110000')" ] || {
  said=$balances
  fail 'the trial balance is not the file'
}
echo 'ok: the trial balance equals the file'

query accounting "SET session_replication_role = replica; UPDATE postings SET state = 'pending', entry_id = NULL"
expect 0 "booked $entry" outbox deliver
[ "$(query ledger 'SELECT count(*) FROM entries')" = 1 ] || fail 'the entry was booked twice'
echo 'ok: sent again, booked once'

expect 0 'acc:opening/1/void 2026-04-01 booked' reverse --posting acc:opening/1 --book
[ "$(query ledger 'SELECT count(*) FROM (SELECT account_id FROM lines GROUP BY 1
  HAVING sum(CASE side WHEN 1 THEN amount ELSE -amount END) <> 0) AS unsettled')" = 0 ] || fail 'the reversal left balances'
opening 1500.00 | expect 0 'acc:opening/2 2026-04-01 booked' \
  opening-balances --date 2026-04-01 --book --difference=1100.00
expect 0 'is in the ledger' outbox verify
echo 'ok: reversed, and booked anew'

fresh_database
opening 1600.00 | expect 1 "conflicted.*$entry" \
  opening-balances --date 2026-04-01 --book --difference=1200.00
[ "$(query ledger 'SELECT count(*) FROM entries')" = 3 ] || fail 'the entry was booked twice'
echo 'ok: the end-to-end test passed'
