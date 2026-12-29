import assert from 'node:assert/strict';
import type { CashMonths } from '../../../../libs/api/src/routes.ts';
import type { Entry } from '../../../../libs/ledger/src/index.ts';
import { sumOf } from './expected.ts';

export function checkCashMonths(report: CashMonths, entries: Entry[], banks: ReadonlySet<string>, moving: string | undefined) {
  const legs = (entry: Entry, wanted: (account: string) => boolean) =>
    sumOf(entry.lines.filter((line) => wanted(line.account_id) && line.currency === report.currency), (line) =>
      line.side === 'SIDE_DEBIT' ? BigInt(line.amount) : -BigInt(line.amount));
  const uncovered = entries.filter((entry) => legs(entry, (account) => banks.has(account)) !== 0n &&
    !report.months.some(({ from, to }) => entry.posting_date >= from && entry.posting_date <= to));
  assert.deepEqual(uncovered, [], 'the report has a month for every bank entry');
  let balance = 0n;
  for (const [month, { from, to }] of report.months.entries()) {
    const within = entries.filter(({ posting_date }) => posting_date >= from && posting_date <= to);
    let [received, paid, between, moved] = [0n, 0n, 0n, 0n];
    for (const entry of within) {
      const banked = legs(entry, (account) => banks.has(account));
      moved += banked;
      if (entry.lines.some((line) => line.account_id === moving)) {
        between += banked;
        continue;
      }
      const undone = entry.external_id.endsWith('/void');
      if ((undone ? -banked : banked) > 0n) received += banked;
      else paid -= banked;
    }
    const figure = (of: { amount: string }[]) => BigInt(of[month]!.amount);
    const shown = {
      received: figure(report.moneyIn.total.months),
      paid: figure(report.moneyOut.total.months),
      between: figure(report.between),
      exchanged: figure(report.exchanged),
      opened: figure(report.opened),
      start: figure(report.start),
      end: figure(report.end),
    };
    const wanted = { received, paid, between, exchanged: 0n, opened: 0n, start: balance, end: balance + moved };
    assert.deepEqual(shown, wanted, `cash in and out from ${from}`);
    assert.equal(shown.received - shown.paid, moved - shown.between, `money in less money out from ${from}`);
    balance += moved;
  }
}
