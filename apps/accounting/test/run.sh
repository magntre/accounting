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

printf 'code,name,type\n110,Dollars,asset\n900,Exchange clearing,asset\n' | expect 0 '2 added' accounts import
expect 0 '900' accounts role --code 900 --role fx_clearing
mapping='{"date":{"column":"Date","format":"YYYY-MM-DD"},"amount":"Amount","description":["Payee"]}'
echo "$mapping" | expect 0 'bank account is added' bank add --account 100 --label Cheque --first-date 2026-04-02
echo "$mapping" | expect 0 'bank account is added' bank add --account 110 --label Dollars --currency USD --first-date 2026-04-02
for line in '100 -100.00' '110 60.00'; do
  printf 'Date,Amount,Payee\n2026-04-02,%s,Dollars bought\n' "${line#* }" |
    expect 0 '1' bank import --account "${line% *}" --save
done
line_of() {
  query accounting "SELECT l.id FROM bank_lines l JOIN bank_accounts b ON b.tenant_id = l.tenant_id
    AND b.id = l.bank_account_id JOIN accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id WHERE a.code = '$1'"
}
expect 0 'booked' bank convert --line "$(line_of 100)" --with "$(line_of 110)" --book
query accounting "INSERT INTO files SELECT tenant_id, gen_random_uuid(), sha256(content), 'application/pdf',
  length(content), 'example.pdf', content, now() FROM books, (SELECT convert_to('%PDF-1.4 example', 'UTF8') AS content) f"

mkdir -m 777 "$sources/export"
in_export() {
  compose run --rm -T -v "$sources/export:/export" "$@"
}
said=$(in_export accounting books export --tenant "$tenant" --out /export/books.zip 2>&1) || fail 'the export'
in_export --no-deps --entrypoint cat accounting /export/books.zip > "$sources/books.zip"
unzip -p "$sources/books.zip" manifest.json > "$sources/manifest"
lines=$(query ledger 'SELECT count(*) FROM lines')
grep -A1 '"name": "plain/7-journal.csv"' "$sources/manifest" | grep -q "\"rows\": $lines," ||
  { said=$(cat "$sources/manifest"); fail "the export's journal is not the $lines lines of the ledger"; }
unzip -p "$sources/books.zip" plain/7-journal.csv | grep -q USD || fail 'the export has no foreign line'
unzip -Z1 "$sources/books.zip" | grep -q '^files/' || fail 'the export keeps no file'
echo "ok: the export holds the $lines lines of the ledger, a foreign one among them, and a file"

fresh_database
opening 1600.00 | expect 1 "conflicted.*$entry" \
  opening-balances --date 2026-04-01 --book --difference=1200.00
[ "$(query ledger 'SELECT count(*) FROM entries')" = 4 ] || fail 'the entry was booked twice'
compose stop ledger > /dev/null
query postgres 'DROP DATABASE ledger WITH (FORCE)'
query postgres 'CREATE DATABASE ledger TEMPLATE template0 OWNER magntre_migrator'
compose run --rm -T migrate
compose start ledger > /dev/null
query postgres 'DROP DATABASE accounting WITH (FORCE)'
query postgres 'CREATE DATABASE accounting OWNER accounting_migrator'
MIGRATOR_DATABASE=postgres://accounting_migrator@postgres:5432/accounting
export MIGRATOR_DATABASE
compose run --rm -T accounting migrate
for _ in 1 2 3 4 5 6 7 8 9 10; do
  said=$(in_export accounting books restore --tenant "$tenant" --from /export/books.zip 2>&1) && break
  printf '%s' "$said" | grep -q UNAVAILABLE || break
  sleep 1
done
printf '%s' "$said" | grep -q 'the trial balances are those of the export' || fail 'the restore'
unset MIGRATOR_DATABASE
[ "$(query ledger 'SELECT count(*) FROM lines')" = "$lines" ] || fail 'the restored ledger has other lines'
expect 0 'is in the ledger' outbox verify
echo 'ok: restored into an empty ledger, with the trial balances of the export'
echo 'ok: the end-to-end test passed'
