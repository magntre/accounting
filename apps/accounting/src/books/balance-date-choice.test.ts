import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Database } from '../database/database.ts';
import { approveBalanceDate, balanceDateChoice, chooseBalanceDate, planBalanceDate, takeBackBalanceDate } from './balance-date-choice.ts';

type State = {
  history?: [string, number][];
  booked?: boolean;
  closed?: string;
  final?: string;
  taxed?: string;
  lines?: boolean;
  imported?: boolean;
  said?: string[];
  gst?: object;
  later?: object;
  last?: object;
  filed?: string;
  used?: boolean;
  gone?: boolean;
};

const now = new Date('2027-01-15T00:00:00Z');
const change = { month: 6, lastEnd: '2026-03-31' };

function books({ history = [['1900-01-01', 3]], booked = true, closed, final, taxed, lines, imported, said, gst, later, last, filed, used = false, gone }: State = {}) {
  const written: string[] = [];
  const answers: [string, object[]][] = [
    ['AS booked', [{ zone: 'UTC', booked }]],
    ['SELECT country FROM books', [{ country: 'NZ' }]],
    ['SELECT 1 FROM balance_dates', gone ? [{}] : []],
    ['SELECT starts_on', history.map(([startsOn, balanceMonth]) => ({ startsOn, balanceMonth }))],
    ['FROM tax_registrations', gst ? [gst, ...(later ? [later] : []), ...(last ? [last] : [])].map((setting) => ({ id: 'r', startsOn: '2025-04-01', registered: true, basis: 'payments', rounding: 'per_line', ...setting })) : []],
    ['FROM tax_rows', [{ used }]],
    ['AS "end" FROM tax_returns', [{ end: filed ?? null }]],
    ['FROM book_closes', closed ? [{ through: closed }] : []],
    ['FROM year_end_versions', [{ day: final ?? null }]],
    ['FROM tax_dues', [{ date: taxed ?? null }]],
    ['FROM year_end_lines', lines ? [{}] : []],
    ['FROM history_imports', imported ? [{}] : []],
    ['FROM events', (said ?? []).map((action) => ({ action }))],
  ];
  const client = {
    query: async (sql: string, given?: unknown[]) => {
      if (sql.trimStart().startsWith('INSERT')) written.push(`${sql} ${JSON.stringify(given)}`);
      const rows = answers.find(([asked]) => sql.includes(asked))?.[1] ?? [];
      return { rows, rowCount: rows.length };
    },
  };
  const database = { withTenant: async (_tenant: string, work: (given: typeof client) => unknown) => work(client) } as unknown as Database;
  return { database, written };
}

test('a change is refused, with what it met, where it would move a year already used', async () => {
  const sixMonthly = { filingMonths: 2, cycleEndMonth: 3 };
  for (const [state, code, value] of [
    [{ final: '2027-03-31' }, 'year_final', '2027-03-31'],
    [{ closed: '2026-04-01' }, 'books_closed', '2026-04-01'],
    [{ lines: true }, 'year_lines', '2026-04-01'],
    [{ imported: true }, 'history_imported', '2026-04-01'],
    [{ gst: sixMonthly }, 'tax_periods', '1,3,5,7,9,11'],
  ] as const) {
    const planned = await planBalanceDate(books(state).database, 'tenant', change, now);
    assert.deepEqual('refused' in planned && [planned.refused[0]!.code, planned.refused[0]!.value], [code, value]);
  }
});

test('the month kept and a year end that was not offered are refused', async () => {
  for (const [asked, code] of [[{ ...change, month: 13 }, 'balance_month'], [{ ...change, month: 3 }, 'balance_same'], [{ ...change, lastEnd: '2026-02-28' }, 'balance_from'], [{ month: 6 }, 'balance_from']] as const) {
    const planned = await planBalanceDate(books().database, 'tenant', asked, now);
    assert.equal('refused' in planned && planned.refused[0]!.code, code);
  }
});

test('the date is chosen freely only while nothing is booked, closed, final or filed', async () => {
  for (const [state, first] of [
    [{ booked: false }, true],
    [{ booked: true }, false],
    [{ booked: false, closed: '2026-03-31' }, false],
    [{ booked: false, final: '2026-03-31' }, false],
    [{ booked: false, taxed: '2026-05-28' }, false],
  ] as const) {
    const found = await balanceDateChoice(books(state).database, 'tenant', now);
    assert.ok(!('refused' in found), JSON.stringify(state));
    assert.equal(found.first, first, JSON.stringify(state));
  }
});

test('the year ends offered include the end of an earlier short year', async () => {
  const found = await balanceDateChoice(books({ history: [['1900-01-01', 3], ['2026-04-01', 6]] }).database, 'tenant', now);
  assert.deepEqual(!('refused' in found) && [found.ends, found.lastEnd], [['2026-06-30', '2027-06-30', '2028-06-30'], '2026-06-30']);
});

test('a change needs approval, and one already made answers the same and writes nothing', async () => {
  const unapproved = books();
  const refused = await chooseBalanceDate(unapproved.database, 'tenant', { ...change, approved: false }, { by: { user: 'u' }, now });
  assert.equal('refused' in refused && refused.refused[0]!.code, 'balance_approval');
  const again = books({ history: [['1900-01-01', 3], ['2026-04-01', 6]] });
  const answered = await chooseBalanceDate(again.database, 'tenant', { ...change, approved: true }, { by: { user: 'u' }, now });
  assert.deepEqual(answered, { from: '2026-04-01', year: { from: '2026-04-01', to: '2026-06-30' } });
  assert.deepEqual([...unapproved.written, ...again.written], []);
});

test('an approval that follows an unapproved first choice is recorded once, and no second date is added', async () => {
  for (const [said, written] of [['balance_date_unapproved', 1], ['balance_date_set', 0]] as const) {
    const made = books({ history: [['1900-01-01', 6]], booked: false, said: [said] });
    await chooseBalanceDate(made.database, 'tenant', { month: 6, approved: true }, { by: { user: 'u' }, now });
    assert.equal(made.written.length, written, said);
    assert.ok(made.written.every((sql) => !sql.includes('balance_dates')));
  }
});

const changed: State = { history: [['1900-01-01', 3], ['2026-04-01', 6]] };
const who = { by: { user: 'u' }, now };

test('the last change is taken back with a new date and an event, and a repeat writes nothing', async () => {
  const made = books(changed);
  assert.equal(await takeBackBalanceDate(made.database, 'tenant', '2026-04-01', who), undefined);
  assert.match(made.written[0]!, /balance_dates[^]*\["tenant","2026-04-01",3\]$/);
  assert.match(made.written[1]!, /events[^]*"balance_date_taken_back"/);
  assert.equal(made.written.length, 2);
  const gone = books({ gone: true });
  assert.equal(await takeBackBalanceDate(gone.database, 'tenant', '2026-04-01', who), undefined);
  assert.deepEqual(gone.written, []);
  for (const from of ['2026-04-01', 'banana']) {
    const unknown = books();
    assert.equal((await takeBackBalanceDate(unknown.database, 'tenant', from, who))?.refused[0]!.code, 'balance_last');
    assert.deepEqual(unknown.written, []);
  }
});

test('a change something depends on stays, as does one that is no longer the last', async () => {
  for (const [state, from, code] of [
    [{ ...changed, final: '2026-06-30' }, '2026-04-01', 'year_final'],
    [{ ...changed, closed: '2026-05-31' }, '2026-04-01', 'books_closed'],
    [{ ...changed, lines: true }, '2026-04-01', 'year_lines'],
    [{ ...changed, imported: true }, '2026-04-01', 'history_imported'],
    [{ ...changed, gst: { filingMonths: 6, cycleEndMonth: 6 } }, '2026-04-01', 'tax_registration'],
    [{ ...changed, gst: { filingMonths: 6, cycleEndMonth: 6 }, used: true }, '2026-04-01', 'tax_registration_kept'],
    [{ history: [...changed.history!, ['2027-07-01', 9]] as [string, number][] }, '2026-04-01', 'balance_last'],
  ] as const) {
    const made = books(state as State);
    const refusal = await takeBackBalanceDate(made.database, 'tenant', from, who);
    assert.equal(refusal?.refused[0]!.code, code);
    assert.deepEqual(made.written, []);
  }
});

test('the approval stays asked for until recorded, also after the change that followed is taken back', async () => {
  for (const [said, unapproved] of [
    [['balance_date_unapproved'], true],
    [['balance_date_unapproved', 'balance_date_set'], false],
    [['balance_date_unapproved', 'balance_date_set', 'balance_date_taken_back'], true],
  ] as const) {
    const made = books({ said: [...said] });
    const found = await balanceDateChoice(made.database, 'tenant', now);
    assert.equal(!('refused' in found) && found.unapproved, unapproved);
    await approveBalanceDate(made.database, 'tenant', who);
    assert.equal(made.written.length, unapproved ? 1 : 0);
    assert.ok(made.written.every((insert) => insert.includes('"balance_date_set"')));
  }
});

const twoMonthly = { filingMonths: 2, cycleEndMonth: 3 };
const together = { ...change, gst: { filingMonths: 2, confirmed: true } };

test('a joined change is refused where the periods are unconfirmed, ill fitting, already changed later or held by tax', async () => {
  for (const [state, asked, code] of [
    [{ gst: twoMonthly }, { ...together, gst: { filingMonths: 2, confirmed: false } }, 'tax_confirm'],
    [{ gst: twoMonthly }, { ...together, gst: { filingMonths: 3, confirmed: true } }, 'filing-months'],
    [{ gst: twoMonthly, later: { filingMonths: 2, cycleEndMonth: 6, startsOn: '2027-01-01' } }, together, 'tax_later'],
    [{ gst: twoMonthly, taxed: '2026-07-10' }, together, 'tax_booked'],
    [{}, together, 'tax_fits'],
  ] as const) {
    const made = books(state);
    const refusal = await chooseBalanceDate(made.database, 'tenant', { ...asked, approved: true }, who);
    assert.equal('refused' in refusal && refusal.refused[0]!.code, code);
    assert.deepEqual(made.written, []);
  }
});

test('a return filed for the period cut short stops the joined change being taken back', async () => {
  const made = books({ ...changed, gst: twoMonthly, later: { filingMonths: 2, cycleEndMonth: 6, startsOn: '2026-07-01' }, filed: '2026-06-30' });
  const refusal = await takeBackBalanceDate(made.database, 'tenant', '2026-04-01', who);
  assert.equal(refusal?.refused[0]!.code, 'tax_booked');
  assert.deepEqual(made.written, []);
});

test('a first choice of balance date plans the periods from the day of registration', async () => {
  const state = { booked: false, gst: { ...twoMonthly, startsOn: '2024-04-01' } };
  const fitting = await planBalanceDate(books(state).database, 'tenant', { ...together, month: 9 }, now);
  assert.equal('refused' in fitting && fitting.refused[0]!.code, 'tax_fits');
  const plan = await planBalanceDate(books(state).database, 'tenant', together, now);
  assert.deepEqual('refused' in plan ? plan : plan.gst, {
    last: null,
    periods: [{ start: '2024-04-01', end: '2024-04-30' }, { start: '2024-05-01', end: '2024-06-30' }],
    due: '2024-05-28',
  });
});

test('a joined change shows the period cut short, the next two and the date the first is due', async () => {
  const plan = await planBalanceDate(books({ gst: twoMonthly }).database, 'tenant', together, now);
  assert.deepEqual('refused' in plan ? plan : plan.gst, {
    last: { start: '2026-06-01', end: '2026-06-30', due: '2026-07-28' },
    periods: [{ start: '2026-07-01', end: '2026-08-31' }, { start: '2026-09-01', end: '2026-10-31' }],
    due: '2026-09-28',
  });
});

test('a later change of periods stops the take back for good only once tax is booked under it', async () => {
  const registered = { filingMonths: 2, cycleEndMonth: 3 };
  const sixMonthly = { filingMonths: 6, cycleEndMonth: 6, startsOn: '2026-10-01' };
  const joinedThen = { filingMonths: 2, cycleEndMonth: 6, startsOn: '2026-07-01' };
  for (const [state, code, value] of [
    [{ gst: registered, later: sixMonthly }, 'tax_periods', undefined],
    [{ gst: registered, later: sixMonthly, taxed: '2026-06-28' }, 'tax_periods', undefined],
    [{ gst: registered, later: sixMonthly, taxed: '2026-10-01' }, 'tax_changes_kept', '2026-10-01'],
    [{ gst: registered, later: sixMonthly, taxed: '2027-09-30' }, 'tax_changes_kept', '2027-09-30'],
    [{ gst: registered, later: joinedThen, last: { ...registered, startsOn: '2027-01-01' } }, 'tax_later', undefined],
    [{ gst: registered, later: joinedThen, last: { ...registered, startsOn: '2027-01-01' }, taxed: '2027-09-30' }, 'tax_changes_kept', '2027-09-30'],
  ] as const) {
    const made = books({ ...changed, ...state });
    const refusal = await takeBackBalanceDate(made.database, 'tenant', '2026-04-01', who);
    assert.deepEqual([refusal?.refused[0]!.code, code === 'tax_changes_kept' ? refusal?.refused[0]!.value : undefined], [code, value]);
    assert.deepEqual(made.written, []);
  }
});
