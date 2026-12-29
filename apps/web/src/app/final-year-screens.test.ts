import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const pages = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.component.ts'))
  .map((name) => [name, readFileSync(`${import.meta.dirname}/${name}`, 'utf8')] as const);

const booksNothingOnItsDates = [
  'bank/accounts', 'books/assets', 'books/assets-import', 'books/close', 'documents/repeat-form', 'documents/tax-invoice', 'rates/rates',
  'reports/account-lines', 'reports/balance-sheet', 'reports/bank-reconciliation', 'reports/cash-months', 'reports/compare', 'reports/customer-statement', 'reports/fx-position', 'reports/owed', 'reports/party-totals', 'reports/profit', 'reports/trial-balance', 'reports/year-end',
  'tax/account', 'tax/amendment', 'tax/filing-form', 'tax/registration', 'tax/return',
].map((name) => `${name}.component.ts`);

test('every screen with a date either warns of a final year or is named here as booking nothing on it', () => {
  const silent = pages.filter(([, source]) => source.includes('type="date"') && !source.includes('<app-final-year '));
  assert.deepEqual(silent.map(([name]) => name).sort(), booksNothingOnItsDates.sort());
});

test('each warning is given the day the booking lands on', () => {
  const bound = (source: string) => [...source.matchAll(/<app-final-year \[date\]="([^"]*)"/g)].map((found) => found[1]).join(' and ');
  const given = Object.fromEntries(pages.map(([name, source]) => [name, bound(source)] as const).filter(([, dates]) => dates));
  assert.deepEqual(given, {
    'journals/journal.component.ts': 'moved()?.bookedOn ?? shown.journal.date',
    'documents/undo-credit.component.ts': 'lands()',
    'documents/take-back.component.ts': 'lands()',
    'documents/invoice-approve.component.ts': 'plan.moved?.bookedOn ?? plan.date',
    'documents/approve.component.ts': 'store.moved()?.bookedOn ?? dayOf() ?? \'\'',
    'bank/coded.component.ts': 'now.moved?.bookedOn ?? line().date',
    'bank/conversion.component.ts': 'plan.moved?.bookedOn ?? plan.date',
    'bank/waiting.component.ts': 'plan.moved?.bookedOn ?? plan.date',
    'bank/entry.component.ts': 'now.plan?.moved?.bookedOn ?? line().date',
    'books/opening.component.ts': 'asAt()',
    'books/opening-correction.component.ts': 'date()',
    'books/unpaid-typed.component.ts': 'item.date',
    'documents/bad-debt.component.ts': 'bookedOn()',
    'documents/bill-form.component.ts': 'text.date',
    'documents/credit-note.component.ts': 'bookedOn()',
    'documents/invoice-form.component.ts': 'text.date',
    'documents/paid-other.component.ts': 'movedTo() ?? store.date()',
    'documents/refund.component.ts': 'movedTo() ?? store.date()',
    'documents/set-off.component.ts': 'movedTo() ?? store.date()',
    'journals/write.component.ts': "step.kind === 'checked' && step.plan.moved ? step.plan.moved.bookedOn : draft.date",
  });
});
