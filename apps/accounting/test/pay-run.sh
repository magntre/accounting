#!/bin/sh
set -eu

root=$(cd "$(dirname "$0")/../../.." && pwd)
project=accounting-pay-run
override=$root/apps/accounting/test/compose.yaml
export CLIENT_SCOPES='"ledger.ledgers", "ledger.accounts", "ledger.post", "ledger.read"'
. "$root/apps/connection-test/harness.sh"
tenant=3f2b1c4a-9d8e-4f7a-b6c5-1a2b3c4d5e6f

compose() {
  docker compose -p "$project" -f "$harness/compose.yaml" -f "$override" \
    -f "$root/apps/accounting/test/pay-run.compose.yaml" "$@"
}
fail() {
  echo "FAILED: $1" >&2
  printf '%s\n' "${said:-}" >&2
  compose logs --tail 40 core ledger accounting-feed >&2
  exit 1
}
query() {
  compose exec -T postgres psql -U postgres -d "$1" -v ON_ERROR_STOP=1 -qAt -F ' ' -c "$2"
}
accounting() {
  compose run --rm -T accounting "$@" --tenant "$tenant"
}
payroll() {
  compose run --rm -T payroll apps/payroll-nz/src/main.ts "$@" --tenant "$tenant"
}
sender() {
  (
    export PAYROLL_DATABASE=postgres://payroll_nz_sender@postgres:5432/payroll_nz
    payroll journal "$@"
  )
}
told() {
  for _ in $(seq 120); do
    said=$(docker logs "$project-sender" 2>&1)
    printf '%s' "$said" | grep -q -- "$1" && return 0
    sleep 1
  done
  fail "journal run did not say: $1"
}
books() {
  query payroll_nz "SELECT journal_id FROM pay_run_journal_ids WHERE run_id = '$1' ORDER BY number DESC LIMIT 1"
}
driver() {
  what=$1
  shift
  compose run --rm -T payroll apps/payroll-nz/test/end-to-end/driver.ts "$what" "$tenant" "$user" "$@" < /dev/null
}
expect() {
  who=$1 wanted=$2 text=$3
  shift 3
  code=0
  said=$("$who" "$@" 2>&1) || code=$?
  [ "$code" = "$wanted" ] || fail "$who $* ended $code, not $wanted"
  printf '%s' "$said" | grep -q -- "$text" || fail "$who $* did not say: $text"
  echo "ok: $who $* -> $text"
}
pay_account() {
  expect accounting 0 "is now booked to account $2" payroll-accounts set --role "$1" --code "$2" < /dev/null
}
again() {
  compose run --rm -T -v "$root/apps/accounting/test/end-to-end/book-again.mjs:/app/book-again.mjs:ro" \
    --entrypoint node accounting book-again.mjs "$tenant" "acc:pay-run/$1" 2027-03-31 2027-04-01
}
balances_are() {
  query accounting 'SELECT code, ledger_account_id FROM accounts' > "$sources/accounts"
  query ledger 'SELECT account_id, sum(CASE side WHEN 1 THEN amount ELSE -amount END) FROM lines GROUP BY 1' \
    > "$sources/balances"
  said=$(while read -r code account; do
    awk -v code="$code" -v account="$account" '$1 == account && $2 != 0 { print code, $2 }' "$sources/balances"
  done < "$sources/accounts" | sort)
  [ "$said" = "$(printf "$1")" ] || fail 'the ledger balances are not the pay run'
  echo 'ok: the ledger balances equal the pay run'
}
lines_are() {
  said=$(query accounting "SELECT a.code, l.side, l.amount FROM posting_lines l
    JOIN postings p ON p.tenant_id = l.tenant_id AND p.id = l.posting_id
    JOIN accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
    WHERE p.external_id = 'acc:pay-run/$1' ORDER BY a.code")
  [ "$said" = "$(printf "$2")" ] || fail "the entry of run $1 is not as worked out"
  echo "ok: the entry of run $1 is as worked out"
}

prepare
compose run --rm -T --entrypoint sh pki /pay-run-pki.sh keys
PAYROLL_DIGEST=$(from_client /client/payroll.secret | core_tool secret-digest)
export PAYROLL_DIGEST
compose run --rm -T -e PAYROLL_DIGEST --entrypoint sh pki /pay-run-pki.sh configure
compose restart core > /dev/null

query postgres 'CREATE DATABASE accounting OWNER accounting_migrator'
query postgres 'CREATE DATABASE payroll_nz OWNER payroll_nz_migrator'
(
  export MIGRATOR_DATABASE=postgres://accounting_migrator@postgres:5432/accounting
  compose run --rm -T accounting migrate
)
(
  export PAYROLL_MIGRATOR_DATABASE=postgres://payroll_nz_migrator@postgres:5432/payroll_nz PAYROLL_DATABASE=
  compose run --rm -T payroll apps/payroll-nz/src/main.ts migrate
)

said=
for _ in $(seq 60); do
  said=$(accounting setup --country NZ --currency NZD --time-zone Pacific/Auckland 2>&1 < /dev/null) && break
  sleep 1
done
printf '%s' "$said" | grep -q 'books are' || fail setup
cat <<'CSV' | expect accounting 0 '7 added' accounts import
code,name,type
400,Wages,expense
410,Employer KiwiSaver,expense
800,PAYE,liability
801,ESCT,liability
802,KiwiSaver,liability
803,Student loan,liability
804,Net wages,liability
CSV
pay_account wages 400
pay_account employer_retirement 410
pay_account tax_payable 800
pay_account employer_contribution_tax_payable 801
pay_account retirement_payable 802
pay_account net_pay_payable 804
compose exec -T postgres pg_dump -U postgres -Fc -f /tmp/before-pay-runs accounting
compose up --detach accounting-feed

expect payroll 0 'the employer is set up' setup --time-zone Pacific/Auckland < /dev/null
cat <<'CSV' | expect payroll 0 'added 1' employees import --by test
employee,name,born,ird_number,ird_last_digits,ird_reference,bank_account,bank_last_digits,bank_reference
E1,Example Worker,1990-05-05,not-given,none,none,not-given,none,none
CSV
cat <<'CSV' | expect payroll 0 'added 1' employments import --by test
employee,role,start,end,end_reason,continues_role,continues_start
E1,Cook,2027-03-01,none,none,none,none
CSV
cat <<'CSV' | expect payroll 0 'added 1' declarations import --by test
employee,dated,received,tax_code,kiwisaver,kiwisaver_rate,esct_amount
E1,2026-11-30,2026-11-30,M SL,member,3.5,54000.00
CSV
cat <<'CSV' | expect payroll 0 'added 1' terms import --by test
employee,role,start,dated,pay_fixed_by,rate,rate_per,overtime_rate,pay_cycle,work_pattern,week_days,day_hours,agreed_by,agreed_on,holiday_region
E1,Cook,2027-03-01,2027-03-01,hour-or-piece,30,hour,none,weekly,mon=8 tue=8 wed=8 thu=8 fri=8,5,8,both,2026-11-20,otago
CSV
expect payroll 0 'user: ' users add --by test --provider google --name Owner --role owner < /dev/null
user=$(printf '%s\n' "$said" | sed -n 's/^user: //p')

driver worked 800 2027-03-01 2027-03-02 2027-03-03 2027-03-04 2027-03-05
run=$(driver pay 2027-03-01 2027-03-07 2027-03-10)
run_books=$(books "$run")

for _ in $(seq 60); do
  code=0
  said=$(sender send 2>&1 < /dev/null) || code=$?
  [ "$code" = 1 ] || break
  sleep 1
done
[ "$code" = 2 ] || fail "journal send ended $code, not 2"
printf '%s' "$said" | grep -q "run $run paid 2027-03-10: HELD UNMAPPED_ROLE" || fail 'the run was not held'
echo 'ok: held, because no account takes the student loan'
expect accounting 0 "$run_books 2027-03-10 HELD UNMAPPED_ROLE" pay-runs list < /dev/null

pay_account student_loan_payable 803
expect sender 0 "run $run paid 2027-03-10: SAVED" send < /dev/null
expect accounting 0 "acc:pay-run/$run_books 2027-03-10 booked" outbox deliver < /dev/null
expect sender 0 "run $run paid 2027-03-10: BOOKED" send < /dev/null
lines_are "$run_books" '400 debit 120000\n410 debit 4200\n800 credit 23139\n801 credit 735\n802 credit 7665\n803 credit 8832\n804 credit 83829'
balances_are '400 120000\n410 4200\n800 -23139\n801 -735\n802 -7665\n803 -8832\n804 -83829'

compose stop accounting-feed
compose exec -T postgres pg_restore -U postgres --clean --if-exists -d accounting /tmp/before-pay-runs
compose up --detach accounting-feed
pay_account student_loan_payable 803
expect sender 2 "run $run paid 2027-03-10: SAVED" again --since 2000-01-01 < /dev/null
expect accounting 0 "acc:pay-run/$run_books 2027-03-10 booked" outbox deliver < /dev/null
for _ in 1 2; do
  expect sender 0 "run $run paid 2027-03-10: BOOKED" again --since 2000-01-01 < /dev/null
done
lines_are "$run_books" '400 debit 120000\n410 debit 4200\n800 credit 23139\n801 credit 735\n802 credit 7665\n803 credit 8832\n804 credit 83829'
balances_are '400 120000\n410 4200\n800 -23139\n801 -735\n802 -7665\n803 -8832\n804 -83829'
[ "$(query ledger 'SELECT count(*) FROM entries')" = 1 ] || fail 'the restored books were booked twice in the ledger'
echo 'ok: after accounting was restored the run was sent again and the ledger still holds it once'

driver worked 600 2027-03-05
replacement=$(driver pay 2027-03-01 2027-03-07 2027-03-10 "$run")
replacement_books=$(books "$replacement")
compose stop accounting-feed
(
  export PAYROLL_DATABASE=postgres://payroll_nz_sender@postgres:5432/payroll_nz
  compose run -d --name "$project-sender" payroll apps/payroll-nz/src/main.ts journal run --tenant "$tenant" > /dev/null
)
told 'nothing was sent'
compose up --detach accounting-feed
told "run $replacement paid 2027-03-10: SAVED"
docker rm -f "$project-sender" > /dev/null
echo 'ok: journal run waited for accounting and then sent the replacement'
expect accounting 0 "acc:pay-run/$replacement_books 2027-03-10 booked" outbox deliver < /dev/null
printf '%s' "$said" | grep -q "acc:pay-run/$run_books/void 2027-03-10 booked" || fail 'the replaced run was not reversed'
expect sender 0 "run $replacement paid 2027-03-10: BOOKED, what it replaces was reversed on 2027-03-10" \
  send < /dev/null
lines_are "$replacement_books" '400 debit 114000\n410 debit 3990\n800 credit 21234\n801 credit 682\n802 credit 7298\n803 credit 8112\n804 credit 80664'
balances_are '400 114000\n410 3990\n800 -21234\n801 -682\n802 -7298\n803 -8112\n804 -80664'
[ "$(query ledger 'SELECT count(*) FROM entries')" = 3 ] || fail 'not the run, its reversal and the replacement'
expect sender 0 'nothing is due' send < /dev/null

compose stop accounting-feed
compose exec -T postgres pg_restore -U postgres --clean --if-exists -d accounting /tmp/before-pay-runs
compose up --detach accounting-feed
pay_account student_loan_payable 803
expect sender 2 "run $replacement paid 2027-03-10: NOT_SAVED REPLACED_NOT_BOOKED" again --since 2000-01-01 < /dev/null
expect accounting 0 "acc:pay-run/$run_books 2027-03-10 booked" outbox deliver < /dev/null
expect sender 2 "run $replacement paid 2027-03-10: SAVED" again --since 2000-01-01 < /dev/null
expect accounting 0 "acc:pay-run/$replacement_books 2027-03-10 booked" outbox deliver < /dev/null
expect sender 0 "run $replacement paid 2027-03-10: BOOKED" again --since 2000-01-01 < /dev/null
balances_are '400 114000\n410 3990\n800 -21234\n801 -682\n802 -7298\n803 -8112\n804 -80664'
[ "$(query ledger 'SELECT count(*) FROM entries')" = 3 ] || fail 'the restored books were booked twice in the ledger'
echo 'ok: a restored run and its correction were sent again in turn and the ledger holds each once'

accounting users add --by test --provider google --name Owner < /dev/null > /dev/null || fail 'accounting users add'
query accounting "INSERT INTO book_closes (tenant_id, seq, to_date, user_id) SELECT tenant_id, 1, '2027-03-10', id FROM users"
driver worked 800 2027-03-05
later=$(driver pay 2027-03-01 2027-03-07 2027-03-17 "$replacement")
later_books=$(books "$later")
expect sender 0 "run $later paid 2027-03-17: SAVED" send < /dev/null
expect accounting 1 "acc:pay-run/$replacement_books/void 2027-03-10 refused PERIOD_LOCKED" outbox deliver < /dev/null
expect accounting 0 "acc:pay-run/$replacement_books/void 2027-03-11 booked" outbox deliver < /dev/null
expect sender 0 "run $later paid 2027-03-17: SAVED" send < /dev/null
expect accounting 0 "acc:pay-run/$later_books 2027-03-17 booked" outbox deliver < /dev/null
expect sender 0 "run $later paid 2027-03-17: BOOKED, what it replaces was reversed on 2027-03-11" send < /dev/null
lines_are "$later_books" '400 debit 120000\n410 debit 4200\n800 credit 23139\n801 credit 735\n802 credit 7665\n803 credit 8832\n804 credit 83829'
balances_are '400 120000\n410 4200\n800 -23139\n801 -735\n802 -7665\n803 -8832\n804 -83829'
driver worked 800 2027-03-08 2027-03-09 2027-03-10 2027-03-11 2027-03-12
closed=$(driver pay 2027-03-08 2027-03-14 2027-03-10)
closed_books=$(books "$closed")
expect sender 0 "run $closed paid 2027-03-10: SAVED" send < /dev/null
expect accounting 1 "acc:pay-run/$closed_books 2027-03-10 refused PERIOD_LOCKED" outbox deliver < /dev/null
expect sender 0 "run $closed paid 2027-03-10: SAVED" send < /dev/null
balances_are '400 120000\n410 4200\n800 -23139\n801 -735\n802 -7665\n803 -8832\n804 -83829'

entries=$(query ledger 'SELECT count(*) FROM entries')
compose stop accounting-feed
compose exec -T postgres pg_restore -U postgres --clean --if-exists -d accounting /tmp/before-pay-runs
compose up --detach accounting-feed
pay_account student_loan_payable 803
expect sender 2 "run $later paid 2027-03-17: NOT_SAVED REPLACED_NOT_BOOKED" again --since 2000-01-01 < /dev/null
expect accounting 0 "acc:pay-run/$run_books 2027-03-10 booked" outbox deliver < /dev/null
expect sender 2 "run $replacement paid 2027-03-10: SAVED" again --since 2000-01-01 < /dev/null
expect accounting 0 "acc:pay-run/$replacement_books 2027-03-10 booked" outbox deliver < /dev/null
expect sender 2 "run $later paid 2027-03-17: SAVED" again --since 2000-01-01 < /dev/null
accounting users add --by test --provider google --name Owner < /dev/null > /dev/null || fail 'accounting users add'
query accounting "INSERT INTO book_closes (tenant_id, seq, to_date, user_id) SELECT tenant_id, 1, '2027-03-10', id FROM users"
expect accounting 1 "acc:pay-run/$replacement_books/void 2027-03-10 refused PERIOD_LOCKED" outbox deliver < /dev/null
expect accounting 0 "acc:pay-run/$replacement_books/void 2027-03-11 booked" outbox deliver < /dev/null
expect sender 2 "run $later paid 2027-03-17: SAVED" again --since 2000-01-01 < /dev/null
expect accounting 0 "acc:pay-run/$later_books 2027-03-17 booked" outbox deliver < /dev/null
expect sender 0 "run $later paid 2027-03-17: BOOKED, what it replaces was reversed on 2027-03-11" again --since 2000-01-01 < /dev/null
balances_are '400 120000\n410 4200\n800 -23139\n801 -735\n802 -7665\n803 -8832\n804 -83829'
[ "$(query ledger 'SELECT count(*) FROM entries')" = "$entries" ] || fail 'books restored across a closing were booked twice'
echo 'ok: restored across a closing, every run was sent again and the ledger gained no entry'
driver worked 800 2027-03-15 2027-03-16
compose exec -T postgres pg_dump -U postgres -Fc -f /tmp/before-lost-run payroll_nz
lost=$(driver pay 2027-03-15 2027-03-21 2027-03-24)
lost_books=$(books "$lost")
expect sender 0 "run $lost paid 2027-03-24: SAVED" send < /dev/null
expect accounting 1 "acc:pay-run/$lost_books 2027-03-24 booked" outbox deliver < /dev/null
expect sender 0 "run $lost paid 2027-03-24: BOOKED" send < /dev/null
entries=$(query ledger 'SELECT count(*) FROM entries')

compose exec -T postgres pg_restore -U postgres --clean --if-exists -d payroll_nz /tmp/before-lost-run
redone=$(driver pay 2027-03-15 2027-03-21 2027-03-24)
[ "$(books "$redone")" = "$lost_books" ] || fail 'the run calculated again has another id'
expect sender 0 "run $redone paid 2027-03-24: BOOKED" send < /dev/null
echo 'ok: a lost run calculated again is booked once'

compose exec -T postgres pg_restore -U postgres --clean --if-exists -d payroll_nz /tmp/before-lost-run
driver worked 800 2027-03-17
other=$(driver pay 2027-03-15 2027-03-21 2027-03-24)
expect sender 2 "run $other paid 2027-03-24: NOT_SAVED ID_IN_USE" send < /dev/null
[ "$(query ledger 'SELECT count(*) FROM entries')" = "$entries" ] || fail 'a lost run was booked twice'
echo 'ok: a lost run calculated again with other amounts is refused and nothing is booked'
expect payroll 0 'in place of the one accounting holds' journal lost --run "$other" < /dev/null
expect payroll 2 'nothing was recorded' journal lost --run "$other" < /dev/null
expect sender 0 "run $other paid 2027-03-24: SAVED" send < /dev/null
expect accounting 0 "acc:pay-run/$(books "$other") 2027-03-24 booked" outbox deliver < /dev/null
printf '%s' "$said" | grep -q "acc:pay-run/$lost_books/void 2027-03-24 booked" || fail 'the lost run was not reversed'
expect sender 0 "run $other paid 2027-03-24: BOOKED" send < /dev/null
echo 'ok: once the lost run is recorded this one replaces it'
query accounting "INSERT INTO book_closes (tenant_id, seq, to_date, user_id) SELECT tenant_id, 2, '2027-03-31', id FROM users"
driver worked 800 2027-03-22
kept=$(driver pay 2027-03-22 2027-03-28 2027-03-31)
kept_books=$(books "$kept")
expect sender 0 "run $kept paid 2027-03-31: SAVED" send < /dev/null
expect accounting 1 "acc:pay-run/$kept_books 2027-03-31 refused PERIOD_LOCKED" outbox deliver < /dev/null
expect sender 0 "run $kept paid 2027-03-31: SAVED" send < /dev/null
expect again 0 'this one: "booked"' "$kept_books" < /dev/null
expect accounting 0 "acc:pay-run/$kept_books 2027-04-01 booked" outbox deliver < /dev/null
expect sender 0 "run $kept paid 2027-03-31: BOOKED, booked on 2027-04-01, not on the pay date" send < /dev/null
echo 'ok: a run refused as locked waited, and was booked again on the first open day'

driver worked 600 2027-03-22
fixed=$(driver pay 2027-03-22 2027-03-28 2027-03-31 "$kept")
fixed_books=$(books "$fixed")
expect sender 0 "run $fixed paid 2027-03-31: SAVED" send < /dev/null
accounting outbox deliver < /dev/null > /dev/null || fail 'the correction was not left waiting'
expect again 0 'this one: "booked"' "$fixed_books" < /dev/null
expect accounting 0 "acc:pay-run/$fixed_books 2027-04-01 booked" outbox deliver < /dev/null
printf '%s' "$said" | grep -q "acc:pay-run/$kept_books/void 2027-04-01 booked" || fail 'the run booked again was not reversed'
expect sender 0 "run $fixed paid 2027-03-31: BOOKED, booked on 2027-04-01" send < /dev/null
echo 'ok: the run booked again was corrected'

driver worked 800 2027-03-29
waiting=$(driver pay 2027-03-29 2027-04-04 2027-03-31)
waiting_books=$(books "$waiting")
expect sender 0 "run $waiting paid 2027-03-31: SAVED" send < /dev/null
expect accounting 1 "acc:pay-run/$waiting_books 2027-03-31 refused PERIOD_LOCKED" outbox deliver < /dev/null
driver worked 600 2027-03-29
instead=$(driver pay 2027-03-29 2027-04-04 2027-03-31 "$waiting")
instead_books=$(books "$instead")
expect sender 0 "run $instead paid 2027-03-31: SAVED" send < /dev/null
expect accounting 1 "acc:pay-run/$instead_books 2027-03-31 refused PERIOD_LOCKED" outbox deliver < /dev/null
expect again 0 'this one: "booked"' "$instead_books" < /dev/null
expect accounting 0 "acc:pay-run/$instead_books 2027-04-01 booked" outbox deliver < /dev/null
expect sender 2 "run $instead paid 2027-03-31: BOOKED, booked on 2027-04-01" send < /dev/null
printf '%s' "$said" | grep -q "run $waiting paid 2027-03-31: REFUSED REPLACED" || fail 'payroll was not told the run was replaced'
[ "$(query accounting "SELECT count(*) FROM postings WHERE external_id = 'acc:pay-run/$waiting_books' AND state <> 'refused'")" = 0 ] ||
  fail 'the run corrected before anyone booked it was booked too'
echo 'ok: a run corrected while it waited is never booked, only its correction'
echo 'ok: the pay run end-to-end test passed'
