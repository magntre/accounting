import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { codingProblems, changedText, earlierText, differenceText, exchangeText, paidAbroadText, preparedPaidText, settledText, taxedText } from './coding-texts.ts';
import type { CodingChoices } from './coding-api.ts';
import { EntryStore, firstAsked, offered, soleOffer, takesShare, transferHints, payeeName, earlierFocus, fromEarlier, leftByChange, paidInto, stillAsked, type EntryState, type Typed } from './entry-state.ts';
import type { Entered } from './parts-draft.ts';
import { found, options } from './find.ts';
import { codingChoices } from './coding-api.ts';

type Ready = Extract<EntryState, { kind: 'ready' }>;

const money = (amount: string) => ({ amount, currency: 'NZD' });
const choices = { registered: false, taxCodes: [], accounts: [{ code: '4000', name: 'Sales' }], documents: [] };
const plan = { plan: 'seen', date: '2026-03-12', amount: money('500'), entry: [{ code: '4000', name: 'Sales', side: 'credit', amount: money('500') }], tax: [], paid: [], warnings: [], hints: [], rate: null, contact: null, note: null };

async function opened(answer: (path: string) => [number, unknown] | undefined = () => undefined, amount = 500n, typed = new Map<string, Typed>(), id = 'b') {
  const sent: [string, unknown][] = [];
  const api = new Api(async (path, init) => {
    sent.push([path, init.body ? JSON.parse(String(init.body)) : undefined]);
    const [status, body] = answer(path) ?? [200, path.endsWith('choices') ? choices : path.endsWith('plan') ? plan : { coding: { state: 'pending' } }];
    return new Response(JSON.stringify(body), { status });
  });
  const entry = new EntryStore(api, { id, amount, currency: 'NZD', decimals: 2, text: 'Direct credit', date: '2026-03-12' }, typed);
  await entry.load();
  return { entry, sent, ready: () => entry.state() as Ready };
}

const refusal = (status: number, ...details: { code: string; row?: number }[]): [number, unknown] => [status, { error: { code: 'refused', requestId: 'r', details } }];

test('what will be booked is shown first, and booking sends the plan that was seen', async () => {
  const { entry, sent, ready } = await opened(undefined, -500n);
  assert.equal(ready().parts[0]?.amount, '5.00');
  entry.change(0, { pays: { account: '4000' } });
  assert.equal(await entry.go(), 'stays');
  assert.equal(ready().plan?.plan, 'seen');
  assert.deepEqual(await entry.go(), { booked: { payee: 'Direct credit', to: '4000 Sales', state: 'pending' } });
  assert.deepEqual(sent.at(-1), ['/api/bank/lines/b/coding', { parts: [{ account: '4000', amount: '-5.00' }], plan: 'seen' }]);
});

test('a booking is told as going to an account, a document, a transfer or several', () => {
  const found = {
    ...choices,
    documents: [{ id: 'i', kind: 'invoice', number: 'INV-7', party: 'Harbour Hardware', outstanding: money('500') }],
    transfers: { accounts: [{ code: '1010', name: 'Savings', currency: 'NZD' }], waiting: [], coded: [] },
  } as unknown as CodingChoices;
  const to = (...pays: object[]) => paidInto(found, pays.map((each) => ({ pays: each }) as Entered));
  assert.equal(to({ account: '4000' }), '4000 Sales');
  assert.equal(to({ document: 'i' }), 'invoice INV-7');
  assert.equal(to({ transfer: '1010' }), '1010 Savings');
  assert.equal(to({ account: '4000' }, { account: '4000' }, { account: '4000' }), '3 accounts');
  assert.equal(to({ account: '4000' }, { document: 'i' }), '2 parts');
});

test('after a file is attached the next thing asked for is the tax code, and otherwise the button that goes on', () => {
  const asked = (registered: boolean, part: object) => stillAsked({ kind: 'ready', choices: { ...choices, registered }, parts: [part] } as unknown as EntryState);
  assert.equal(asked(true, {}), undefined);
  assert.equal(asked(true, { pays: { account: '4000' } }), 'tax');
  assert.equal(asked(false, { pays: { account: '4000' } }), 'go');
  assert.equal(asked(true, { pays: { account: '4000' }, tax: 'standard_purchase' }), 'go');
  assert.equal(asked(true, { pays: { document: 'i' } }), 'go');
  assert.equal(stillAsked({ kind: 'loading' } as unknown as EntryState), undefined);
});

test('nothing is sent while a part is unfinished, and a change drops the plan', async () => {
  const { entry, sent, ready } = await opened();
  await entry.go();
  assert.deepEqual(ready().problems, ['Choose an account, an invoice or a bill.']);
  assert.equal(sent.length, 1);
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  entry.change(0, { amount: '4' });
  assert.equal(ready().plan, undefined);
  entry.split();
  assert.equal(ready().parts[1]?.amount, '1.00');
  await entry.go();
  assert.deepEqual(ready().problems, ['Part 2: choose an account, an invoice or a bill.']);
  entry.remove(1);
  entry.remove(0);
  assert.equal(ready().parts.length, 1);
});

test('what was typed on a line is there when it is opened again and on no other line, until it is booked', async () => {
  const typed = new Map<string, Typed>();
  const first = await opened(undefined, 500n, typed);
  first.entry.change(0, { pays: { account: '4000' }, amount: '4' });
  first.entry.describe({ payee: 'Vale', note: 'half' });
  await first.entry.go();
  const other = await opened(undefined, 500n, typed, 'c');
  assert.deepEqual([other.ready().parts[0]?.amount, other.ready().payee, other.ready().note], ['5.00', undefined, '']);
  const again = await opened(undefined, 500n, typed);
  const { parts, payee, note, plan: seen } = again.ready();
  assert.deepEqual([parts[0]?.pays, parts[0]?.amount, payee, note, seen], [{ account: '4000' }, '4', 'Vale', 'half', undefined]);
  again.entry.change(0, { amount: '5' });
  await again.entry.go();
  assert.ok('booked' in Object(await again.entry.go()));
  assert.equal(typed.size, 0);
});

test('an account fills the tax code last used with it and says from which line, never the tax invoice', async () => {
  const last = { tax: 'standard_purchase', date: '2026-02-03', text: 'VALE SUPPLIES' };
  const registered = {
    ...choices,
    registered: true,
    taxCodes: [{ code: 'standard_purchase', direction: 'purchase', label: 'GST on purchases', supplyInfo: true, reasons: [] }, { code: 'outside', direction: 'none', label: 'Outside GST', supplyInfo: false, reasons: [] }],
    accounts: [{ code: '400', name: 'Supplies', last: { ...last, reason: 'exported' } }, { code: '401', name: 'Fees' }, { code: '402', name: 'Gone', last: { ...last, tax: 'retired' } }, { code: '403', name: 'Drawings', usual: { tax: 'outside', of: 'drawings' } }],
  };
  const { entry, ready } = await opened((path) => (path.endsWith('choices') ? [200, registered] : undefined));
  const part = () => [ready().parts[0]!.tax, ready().parts[0]!.supplyInfo, ready().parts[0]!.filled];
  entry.change(0, { pays: { account: '400' } });
  assert.deepEqual(part(), ['standard_purchase', '', { date: '2026-02-03', text: 'VALE SUPPLIES' }]);
  assert.equal(ready().parts[0]!.reason, 'exported');
  entry.change(0, { supplyInfo: 'held' });
  entry.change(0, { pays: { account: '400' } });
  assert.equal(ready().parts[0]!.supplyInfo, 'held');
  entry.change(0, { pays: { account: '401' } });
  assert.deepEqual(part(), ['', '', undefined]);
  entry.change(0, { pays: { account: '402' } });
  assert.deepEqual(part(), ['', '', undefined]);
  entry.change(0, { pays: { account: '400' } });
  entry.change(0, { tax: 'outside', reason: '' });
  entry.change(0, { pays: { account: '401' } });
  entry.change(0, { pays: { account: '400' } });
  assert.deepEqual(part(), ['outside', '', undefined]);
  entry.change(0, { tax: '' });
  entry.change(0, { pays: { account: '403' } });
  assert.deepEqual(part(), ['outside', '', { usual: 'drawings' }]);
  entry.change(0, { pays: { account: '401' } });
  assert.deepEqual(part(), ['', '', undefined]);
});

test('a kept payment of a document says what is owed now', async () => {
  const typed = new Map<string, Typed>();
  const invoice = { id: 'i', kind: 'invoice', number: 'INV-9', party: 'A customer', date: '2026-03-01', outstanding: money('500') };
  let current = { ...choices, documents: [invoice] };
  const answer = (path: string): [number, unknown] | undefined => (path.endsWith('choices') ? [200, current] : undefined);
  const first = await opened(answer, 500n, typed);
  first.entry.change(0, { pays: { document: 'i' }, find: 'before' });
  current = { ...current, documents: [{ ...invoice, outstanding: money('400') }] };
  const again = await opened(answer, 500n, typed);
  assert.match(again.ready().parts[0]!.find, /INV-9.*4\.00 open$/);
});

test('what was typed on a line that is no longer to code is dropped', async () => {
  const typed = new Map<string, Typed>();
  const { entry } = await opened((path) => (path.endsWith('plan') ? refusal(409, { code: 'coded' }) : undefined), 500n, typed);
  entry.change(0, { pays: { account: '4000' } });
  assert.equal(typeof (await entry.go()), 'object');
  assert.equal(typed.size, 0);
});

test('a changed plan is looked at again, and a save with no answer can be pressed again', async () => {
  let save: [number, unknown] = refusal(409, { code: 'plan_changed' });
  const { entry, ready } = await opened((path) => (path.endsWith('/coding') ? save : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(await entry.go(), 'stays');
  assert.equal(ready().plan, undefined);
  assert.match(ready().problems[0]!, /^What would be booked has changed/);
  await entry.go();
  save = [502, {}];
  assert.equal(await entry.go(), 'stays');
  assert.equal(ready().plan?.plan, 'seen');
  assert.match(ready().problems[0]!, /a line is never booked twice/);
});

test('a reversal the books hold another entry for says nothing was taken back', () => {
  assert.match(codingProblems(new ApiError(400, 'refused', 'r', [{ code: 'conflicted' }]), false)[0]!, /^Nothing was taken back/);
});

test('refusals name their part, and choices that are not as agreed stop the form', async () => {
  const refused = await opened((path) => (path.endsWith('plan') ? refusal(422, { code: 'unknown_account', row: 1 }, { code: 'sum' }) : undefined));
  refused.entry.change(0, { pays: { account: '1' } });
  await refused.entry.go();
  assert.deepEqual(refused.ready().problems, ['No account has this code.', 'The parts do not add up to the line.']);
  refused.entry.split();
  refused.entry.change(0, { amount: '4' });
  refused.entry.change(1, { pays: { account: '1' }, amount: '1' });
  await refused.entry.go();
  assert.deepEqual(refused.ready().problems, ['Part 1: no account has this code.', 'The parts do not add up to the line.']);
  const wrong = await opened(() => [200, { ...choices, taxCodes: [{ code: 'x', label: 'x', reasons: [] }] }]);
  assert.equal(wrong.entry.state().kind, 'failed');
});

test('a plan with a figure that is not minor units is not shown, and what is left over is said', async () => {
  const wrong = await opened((path) => (path.endsWith('plan') ? [200, { ...plan, amount: money('5.00') }] : undefined));
  wrong.entry.change(0, { pays: { account: '4000' } });
  await wrong.entry.go();
  assert.equal(wrong.ready().plan, undefined);
  wrong.entry.change(0, { amount: '4.99' });
  await wrong.entry.go();
  assert.deepEqual(wrong.ready().problems, ['The parts do not add up to the line: 0.01 is left.']);
  wrong.entry.change(0, { amount: '5.01' });
  await wrong.entry.go();
  assert.deepEqual(wrong.ready().problems, ['The parts do not add up to the line: 0.01 too much.']);
});

test('an answer that does not say the line is on its way is not taken as booked', async () => {
  const { entry, ready } = await opened((path) => (path.endsWith('/coding') ? [200, { coding: { key: 'k', state: 'refused' } }] : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(await entry.go(), 'stays');
  assert.ok(ready().problems.length);
});

test('a line that is no longer to code is said to be gone, with the reason', async () => {
  for (const [code, words] of [['coded', 'This line is coded already. To change it, take the coding back first.'], ['held', 'This line is held as a possible duplicate.'], ['gone', 'The bank no longer has this line.'], ['excluded', 'This line is left out.'], ['no_line', 'This line is no longer there.']]) {
    const { entry } = await opened((path) => (path.endsWith('plan') ? refusal(409, { code: code! }) : undefined));
    entry.change(0, { pays: { account: '4000' } });
    assert.deepEqual(await entry.go(), { gone: words });
  }
});

test('a refused booking drops the plan, reads the choices again and says what changed', async () => {
  const invoice = { id: 'i', kind: 'invoice', number: 'INV-9', party: 'A customer', date: '2026-03-01', outstanding: money('500') };
  const account = { code: '4000', name: 'Sales', role: null as string | null };
  let current = { registered: true, taxCodes: [{ code: 'outside', direction: 'none', label: 'Outside GST', supplyInfo: false, reasons: [] }], accounts: [account], documents: [invoice] };
  let save = refusal(400, { code: 'outstanding', row: 1 });
  const { entry, ready } = await opened((path) => (path.endsWith('choices') ? [200, current] : path.endsWith('/coding') ? save : undefined));
  entry.change(0, { pays: { document: 'i' }, find: 'before' });
  await entry.go();
  current = { ...current, documents: [{ ...invoice, outstanding: money('400') }] };
  await entry.go();
  assert.equal(ready().plan, undefined);
  assert.deepEqual(ready().problems, ['This is more than is still owed on the invoice or bill, or the wrong way round. Change the amount.']);
  assert.match(ready().parts[0]!.find, /INV-9.*4\.00 open$/);
  entry.change(0, { pays: { account: '4000' }, tax: 'standard_sale' });
  await entry.go();
  current = { ...current, accounts: [{ ...account, role: 'gateway_clearing' }] };
  save = refusal(400, { code: 'account', row: 1 });
  await entry.go();
  assert.deepEqual(ready().problems, ['This account takes only the GST code Outside GST.']);
  entry.change(0, { tax: 'outside' });
  await entry.go();
  await entry.go();
  assert.deepEqual(ready().problems, ['This account cannot be used here. Choose another.']);
});

test('a payee and a note are sent with both steps, filled in from a line that reads the same, and a change drops the plan', async () => {
  const last = { contact: { id: 'c', name: 'Harbour Supplies' } };
  const { entry, sent, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, last }] : undefined));
  assert.equal(payeeName(ready()), 'Harbour Supplies');
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  entry.describe({ note: ' March ' });
  assert.equal(ready().plan, undefined);
  await entry.go();
  await entry.go();
  const about = { parts: [{ account: '4000', amount: '5.00' }], contact: { name: 'Harbour Supplies' }, note: 'March' };
  assert.deepEqual(sent.slice(-2).map(([, body]) => body), [about, { ...about, plan: 'seen' }]);
});

test('paying a document takes its party, unless a name was typed', async () => {
  const documents = [{ id: 'i', kind: 'invoice', number: 'INV-1', party: 'Kowhai Cafe', date: '2026-03-01', outstanding: money('500') }];
  const last = { contact: { id: 'c', name: 'Harbour Supplies' } };
  const { entry, sent, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, documents, last }] : undefined));
  entry.change(0, { pays: { document: 'i' } });
  assert.equal(payeeName(ready()), 'Kowhai Cafe');
  await entry.go();
  assert.deepEqual((sent.at(-1)![1] as { contact: unknown }).contact, { name: 'Kowhai Cafe' });
  entry.change(0, { pays: { account: '4000' } });
  assert.equal(payeeName(ready()), 'Harbour Supplies');
  entry.describe({ payee: '' });
  await entry.go();
  assert.equal((sent.at(-1)![1] as { contact?: unknown }).contact, undefined);
  entry.describe({ payee: 'Someone else' });
  entry.change(0, { pays: { document: 'i' } });
  assert.equal(payeeName(ready()), 'Someone else');
});

test('parts paying different parties take no name', async () => {
  const bill = (id: string, party: string) => ({ id, kind: 'bill', number: id, party, date: '2026-03-01', outstanding: money('200') });
  const { entry, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, documents: [bill('a', 'Kowhai Cafe'), bill('b', 'Harbour Supplies')] }] : undefined));
  entry.change(0, { pays: { document: 'a' } });
  entry.split();
  entry.change(1, { pays: { document: 'b' } });
  assert.equal(payeeName(ready()), '');
});

test('a name and a note left blank are not sent', async () => {
  const { entry, sent } = await opened(() => undefined);
  entry.change(0, { pays: { account: '4000' } });
  entry.describe({ payee: '  ', note: ' ' });
  await entry.go();
  assert.deepEqual(sent.at(-1)![1], { parts: [{ account: '4000', amount: '5.00' }] });
});

test('a plan with a new payee and a rate is read, and one with a note that is not words is not', async () => {
  const rate = { quoted: '1.0950', quote: 'home_per_foreign', date: '2026-03-12', source: 'a source' };
  let answer: object = { ...plan, rate, contact: { id: null, name: 'A new name' } };
  const { entry, ready } = await opened((path) => (path.endsWith('plan') ? [200, answer] : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(ready().plan?.contact?.name, 'A new name');
  assert.deepEqual(ready().plan?.rate, rate);
  answer = { ...plan, note: 5 };
  entry.describe({ note: 'March' });
  await entry.go();
  assert.equal(ready().plan, undefined);
  assert.notDeepEqual(ready().problems, []);
});

test('the rate is said the way round it was quoted', () => {
  const rate = { quoted: '0.5500', quote: 'foreign_per_home' as const, date: '2026-03-12', source: 'a source' };
  assert.equal(exchangeText(rate, 'EUR', 'NZD', 2026), 'Exchange rate of 12 Mar: 1 NZD = 0.5500 EUR (a source).');
  assert.equal(exchangeText({ ...rate, quote: 'home_per_foreign' }, 'EUR', 'NZD', 2026), 'Exchange rate of 12 Mar: 1 EUR = 0.5500 NZD (a source).');
  for (const [quoted, shown] of [['1.09500000', '1.0950'], ['1.00000000', '1.0000'], ['0.58123400', '0.581234'], ['2', '2.0000']]) {
    assert.ok(exchangeText({ ...rate, quoted: quoted! }, 'EUR', 'NZD', 2026).includes(`= ${shown} EUR`));
  }
});

test('a line in a locked period is booked on the day that was shown', async () => {
  const moved = { bookedOn: '2026-04-01' };
  const { entry, sent } = await opened((path) => (path.endsWith('plan') ? [200, { ...plan, moved }] : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.ok('booked' in Object(await entry.go()));
  assert.equal(sent.at(-1)![0], '/api/bank/lines/b/coding?bookOn=2026-04-01');
});

test('what a part pays in another currency starts as all that is open, and again for another document', async () => {
  const owed = (id: string, amount: string) => ({ id, kind: 'bill', number: id, party: 'Harbour', outstanding: { amount, currency: 'USD' } });
  const { entry, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, foreignDocuments: [owed('u', '146000'), owed('v', '5')] }] : undefined));
  entry.change(0, { pays: { document: 'u', currency: 'USD' } });
  assert.equal(ready().parts[0]?.settles, '1460.00');
  entry.change(0, { settles: '100' });
  entry.change(0, { pays: { document: 'u', currency: 'USD' }, find: 'Bill US-9' });
  assert.equal(ready().parts[0]?.settles, '100');
  entry.change(0, { pays: { document: 'v', currency: 'EUR' } });
  assert.equal(ready().parts[0]?.settles, '0.05');
  entry.change(0, { pays: { account: '4000' } });
  assert.equal(ready().parts[0]?.settles, '');
});

test('the rate that follows from both amounts is said with them, and none for nothing', () => {
  const bill = { kind: 'bill', number: 'US-9' };
  assert.equal(paidAbroadText(bill, -10000n, 'USD', -16500n, 'NZD', 2), 'Pays 100.00 USD of bill US-9 with 165.00 NZD: 1 USD = 1.6500 NZD.');
  const back = { row: 1, kind: 'invoice', number: 'INV-7', amount: { amount: '-23000', currency: 'NZD' } };
  assert.equal(preparedPaidText(back, 'NZD', 2), 'Refunds 230.00 of invoice INV-7');
  assert.equal(settledText(back, '23000', 2), 'Pays 230.00 of invoice INV-7');
  assert.equal(paidAbroadText(bill, 30000n, 'EUR', 50000n, 'NZD', 2), 'Pays 300.00 EUR of bill US-9 with 500.00 NZD: 1 EUR = 1.6667 NZD.');
  assert.equal(paidAbroadText(bill, 0n, 'USD', 500n, 'NZD', 2), 'Pays 0.00 USD of bill US-9 with 5.00 NZD.');
});

test('an exchange difference is a gain or a loss in words, without a sign', () => {
  assert.equal(differenceText({ amount: '1500', currency: 'NZD' }, 2), 'Exchange gain of 15.00 NZD');
  assert.equal(differenceText({ amount: '-123456', currency: 'NZD' }, 2), 'Exchange loss of 1,234.56 NZD');
});

test('a plan is shown with an exchange difference in money and refused with one that is not', async () => {
  const paid = { row: 1, kind: 'bill', number: 'US-9', amount: money('500'), tax: money('0') };
  for (const [answer, shown] of [
    [{ ...plan, paid: [{ ...paid, exchange: money('-3') }], exchange: money('0') }, true],
    [{ ...plan, paid: [{ ...paid, exchange: '-3' }] }, false],
    [{ ...plan, exchange: { amount: '1.50', currency: 'NZD' } }, false],
  ] as const) {
    const { entry, ready } = await opened((path) => (path.endsWith('plan') ? [200, answer] : undefined));
    entry.change(0, { pays: { account: '4000' } });
    await entry.go();
    assert.equal(ready().plan !== undefined, shown);
  }
});

test('what the books cannot do yet is said in words', () => {
  const refused = new ApiError(400, 'refused', 'r', [{ code: 'not-built', row: 1 }]);
  assert.deepEqual(codingProblems(refused, false), ['Part 1: this cannot be done yet.']);
});

test('a prepared coding names another currency and its exchange difference', () => {
  const invoice = { kind: 'invoice', number: 'INV-7', amount: money('11500') };
  assert.equal(preparedPaidText(invoice, 'NZD', 2), 'Pays 115.00 of invoice INV-7');
  assert.equal(preparedPaidText({ ...invoice, amount: { amount: '10000', currency: 'USD' }, exchange: money('-250') }, 'NZD', 2), 'Pays 100.00 USD of invoice INV-7. Exchange loss of 2.50 NZD.');
});

test('a missing rate names the currency to add, until something is changed', async () => {
  const { entry, ready } = await opened((path) => (path.endsWith('plan') ? [400, { error: { code: 'refused', requestId: 'r', details: [{ code: 'no_rate', value: 'USD' }] } }] : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.deepEqual(ready().unrated, ['USD']);
  assert.deepEqual(ready().problems, ['There is no USD exchange rate for this date. Add the rate in Settings, Exchange rates.']);
  entry.describe({ note: 'later' });
  assert.equal(ready().unrated, undefined);
  await entry.go();
  entry.change(0, { pays: { account: '4000' } });
  assert.equal(ready().unrated, undefined);
});

test('choosing another account forgets what was said about a gateway payout', async () => {
  const { entry, ready } = await opened();
  entry.change(0, { pays: { account: '620' } });
  entry.change(0, { payout: 'USD', taken: '10', fee: '1', feeAccount: '404' });
  entry.change(0, { pays: { account: '620' } });
  assert.equal(ready().parts[0]!.payout, 'USD');
  entry.change(0, { pays: { account: '200' } });
  const { payout, taken, fee, feeAccount } = ready().parts[0]!;
  assert.deepEqual({ payout, taken, fee, feeAccount }, { payout: '', taken: '', fee: '', feeAccount: '' });
});

test('a line starts as the last two alike were coded, marked so, and a change of account takes the mark away', async () => {
  const again = { account: '4000', tax: 'standard_sale', date: '2026-02-01', text: 'RENT 0201' };
  const registered = { ...choices, registered: true, taxCodes: [{ code: 'standard_sale', direction: 'sale', label: 'GST', supplyInfo: false, reasons: [] }] };
  const { entry, ready, sent } = await opened((path) => (path.endsWith('choices') ? [200, { ...registered, again }] : undefined));
  const [part] = ready().parts;
  assert.deepEqual([part!.pays, part!.tax, part!.again], [{ account: '4000' }, 'standard_sale', { date: '2026-02-01', text: 'RENT 0201' }]);
  assert.equal(sent.some(([path]) => path.endsWith('/coding')), false);
  entry.change(0, { pays: undefined, find: '' });
  assert.equal(ready().parts[0]!.again, undefined);
});

test('a line filled with a gateway account that holds foreign money still asks what was paid out', async () => {
  const again = { account: '620', date: '2026-02-01', text: 'PAYOUT' };
  const accounts = [{ code: '620', name: 'Card clearing', type: 'asset', role: 'gateway_clearing', holds: ['USD'] }];
  const { ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, accounts, again }] : undefined));
  assert.deepEqual([ready().parts[0]!.pays, firstAsked(ready())], [{ account: '620' }, 'pays']);
});

test('a line that fits an open document is not filled in from last time', async () => {
  const again = { account: '4000', date: '2026-02-01', text: 'RENT' };
  const documents = [{ id: 'i', kind: 'invoice', number: 'INV-1', party: 'Kowhai Cafe', date: '2026-03-01', outstanding: money('500') }];
  const { ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, documents, again }] : undefined));
  assert.equal(ready().parts[0]!.pays, undefined);
});

test('an account, tax code or reason no longer offered is not filled in', async () => {
  const from = { date: '2026-02-01', text: 'RENT' };
  const zero = { code: 'zero_sale', direction: 'sale', label: 'Zero', supplyInfo: false, reasons: [{ code: 'exported', label: 'Exported' }] };
  const filled = async (again: object) => {
    const answer = { ...choices, registered: true, taxCodes: [zero], again: { ...from, account: '4000', ...again } };
    const { ready } = await opened((path) => (path.endsWith('choices') ? [200, answer] : undefined));
    const [part] = ready().parts;
    return [part!.pays, part!.tax, part!.reason, firstAsked(ready())];
  };
  assert.deepEqual(await filled({ account: '9999' }), [undefined, '', '', 'pays']);
  assert.deepEqual(await filled({ tax: 'withdrawn', reason: 'exported' }), [{ account: '4000' }, '', '', 'pays']);
  assert.deepEqual(await filled({ tax: 'zero_sale', reason: 'withdrawn' }), [{ account: '4000' }, 'zero_sale', '', 'go']);
  assert.deepEqual(await filled({ tax: 'zero_sale', reason: 'exported' }), [{ account: '4000' }, 'zero_sale', 'exported', 'go']);
});

test('a filled line asks first for the GST code where its tax code has a tax invoice to answer', async () => {
  const bought = { code: 'standard_purchase', direction: 'purchase', label: 'GST', supplyInfo: true, reasons: [] };
  const again = { account: '4000', tax: 'standard_purchase', date: '2026-02-01', text: 'RENT' };
  const { entry, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, registered: true, taxCodes: [bought], again }] : undefined));
  assert.equal(firstAsked(ready()), 'tax');
  entry.change(0, { supplyInfo: 'held' });
  assert.equal(firstAsked(ready()), 'go');
});

test('invoices of a billing system are read with and without an account, and a wrong shape is refused', async () => {
  const invoice = { id: 'i8', number: 'INV-8', party: 'Kowhai Cafe', total: money('4600') };
  const read = async (billed: unknown) => {
    const { entry } = await opened((path) => (path.endsWith('choices') ? [200, { ...choices, billed }] : undefined));
    return entry.state().kind;
  };
  assert.equal(await read([invoice, { ...invoice, account: '620', usedBefore: true, refundedFrom: '620' }]), 'ready');
  for (const wrong of [{}, [{ ...invoice, account: null }], [{ ...invoice, usedBefore: 'yes' }], [{ ...invoice, refundedFrom: 620 }], [{ ...invoice, total: '4600' }], [{ ...invoice, number: 8 }], [{ ...invoice, id: undefined }]]) {
    assert.notEqual(await read(wrong), 'ready', JSON.stringify(wrong));
  }
});

test('of two bills with no number for the same money, the second chosen is the one paid', async () => {
  const bill = (document: string, date: string) => ({ id: document, kind: 'bill' as const, number: '', party: 'Market Stall', date, outstanding: money('2300') });
  const two = { ...choices, accounts: [], last: null, documents: [bill('b1', '2026-07-02'), bill('b2', '2026-07-02'), bill('b3', '2026-07-09')] };
  const all = options(two, [], { amount: -2300n, decimals: 2 }, 2026);
  assert.deepEqual(all.slice(0, 3).map(({ label }) => label), [
    'Bill of 2 Jul with no number, Market Stall, 23.00 open',
    'Bill of 2 Jul with no number, Market Stall (2), 23.00 open',
    'Bill of 9 Jul with no number, Market Stall, 23.00 open',
  ]);
  const { entry, sent } = await opened((path) => (path.endsWith('choices') ? [200, two] : undefined), -2300n);
  entry.change(0, { pays: found(all, all[1]!.label)!.pays });
  await entry.go();
  await entry.go();
  assert.deepEqual(sent.at(-1), ['/api/bank/lines/b/coding', { parts: [{ document: 'b2', amount: '-23.00' }], contact: { name: 'Market Stall' }, plan: 'seen' }]);
});

test('after a split the last part follows the others until an amount is typed in it', async () => {
  const { entry, ready } = await opened(undefined, -13800n);
  const amounts = () => ready().parts.map(({ amount }) => amount);
  entry.split();
  entry.change(0, { amount: '100' });
  assert.deepEqual(amounts(), ['100', '38.00']);
  entry.change(1, { amount: '30' });
  entry.change(0, { amount: '90' });
  assert.deepEqual(amounts(), ['90', '30']);
  entry.split();
  entry.change(2, { settles: '10' });
  entry.change(0, { amount: '80' });
  assert.deepEqual(amounts(), ['80', '30', '18.00']);
});

test('an earlier line that reads nearly the same is offered, filled in only when pressed, and never the tax invoice', async () => {
  const alike = { account: '400', tax: 'standard_purchase', date: '2026-02-12', text: 'Coast Power FEB' };
  const offering: CodingChoices = { ...choices, registered: true, accounts: [{ code: '400', name: 'Power', type: 'expense', role: null }], taxCodes: [{ code: 'standard_purchase', label: 'Purchase with GST', direction: 'purchase', supplyInfo: true, reasons: [] }], last: null, alike };
  const { entry, sent, ready } = await opened((path) => (path.endsWith('choices') ? [200, offering] : undefined), -500n);
  assert.equal(ready().parts[0]?.find, '');
  entry.repeat();
  const { find, tax, supplyInfo, again } = ready().parts[0]!;
  assert.deepEqual([find, tax, supplyInfo, again], ['400 Power', 'standard_purchase', '', { date: alike.date, text: alike.text }]);
  assert.equal(sent.length, 1);
  const line = { id: 'l', amount: -500n, currency: 'NZD', decimals: 2, text: 'Coast Power MAR', date: '2026-03-12' };
  const [part] = ready().parts;
  const empty = { ...part!, find: '', pays: undefined };
  assert.equal(offered(offering, line, [empty])?.account, '400 Power');
  assert.equal(offered({ ...offering, alike: { ...alike, tax: undefined } }, line, [empty])?.account, '400 Power');
  assert.equal(offered(offering, line, [part!]), undefined);
  assert.equal(offered(offering, line, [empty, empty]), undefined);
  assert.equal(offered({ ...offering, accounts: [] }, line, [empty]), undefined);
  const bill = { id: 'b', kind: 'bill' as const, number: 'B-1', party: 'Coast Power', date: '2026-03-01', outstanding: { amount: '500', currency: 'NZD' } };
  assert.equal(offered({ ...offering, documents: [bill] }, line, [empty]), undefined);
  assert.equal(offered({ ...offering, transfers: { accounts: [], waiting: [{ line: 'w', account: '120', date: '2026-03-10' }], coded: [] } }, line, [empty]), undefined);
});

test('money moved to another own account fills from the waiting side, is sent with it and without a tax code or payee', async () => {
  const transfers = { accounts: [{ code: '120', name: 'Credit card', currency: 'NZD' }], waiting: [{ line: 'w', account: '120', date: '2026-03-10' }], coded: [] };
  const known = { ...choices, registered: true, transfers, last: { contact: { id: 'c', name: 'Vale' } } };
  const { entry, sent, ready } = await opened((path) => (path.endsWith('choices') ? [200, known] : undefined), -500n);
  const option = found(options(ready().choices, [], { amount: -500n, decimals: 2 }), 'credit card')!;
  assert.deepEqual([option.label, option.pays], ['To my other account: 120 Credit card', { transfer: '120' }]);
  assert.equal(options(ready().choices, [], { amount: 500n, decimals: 2 })[0]?.label, 'From my other account: 120 Credit card');
  entry.change(0, { pays: { transfer: '120', other: 'w' } });
  assert.equal(payeeName(ready()), '');
  await entry.go();
  assert.deepEqual(sent.at(-1), ['/api/bank/lines/b/coding/plan', { parts: [{ account: '120', amount: '-5.00', other: 'w' }] }]);
});

test('a transfer that is refused says it in words about the two accounts, once', async () => {
  const known = { ...choices, transfers: { accounts: [{ code: '120', name: 'Credit card', currency: 'USD' }], waiting: [], coded: [] } };
  const answer = (path: string): [number, unknown] | undefined => (path.endsWith('choices') ? [200, known] : path.endsWith('plan') ? refusal(409, { code: 'other_currency' }, { code: 'other_currency' }) : undefined);
  const { entry, ready } = await opened(answer);
  entry.change(0, { pays: { transfer: '120' } });
  await entry.go();
  assert.deepEqual(ready().problems, ['The two accounts have different currencies. Record this as a conversion instead.']);
  assert.deepEqual(codingProblems(new ApiError(409, 'refused', 'r', [{ code: 'which_side' }, { code: 'which_side' }]), false), [
    'More than one transfer could be the other side of this one. Say which above.',
  ]);
});

test('one suggestion at a time: a document, then a waiting side, then an earlier line, and only then a coded one', async () => {
  const side = { line: 'w', account: '120', date: '2026-03-10' };
  const coded = [{ line: 'c', account: '120', date: '2026-03-09', coded: { code: '400', name: 'Power' } }];
  const transfers = { accounts: [], waiting: [side], coded };
  const alike = { account: '400', date: '2026-02-12', text: 'Coast Power FEB' };
  const known: CodingChoices = { ...choices, accounts: [{ code: '400', name: 'Power', type: 'expense', role: null }], last: null, transfers };
  const line = { id: 'l', amount: -500n, currency: 'NZD', decimals: 2, text: 'Coast Power MAR', date: '2026-03-12' };
  const part = { find: '', pays: undefined, tax: '', reason: '', supplyInfo: '' as const, amount: '', settles: '', payout: '', taken: '', fee: '', feeAccount: '' };
  const none = { waiting: [], coded: [] };
  const bill = { id: 'b', kind: 'bill' as const, number: 'B-1', party: 'Coast Power', date: '2026-03-01', outstanding: { amount: '500', currency: 'NZD' } };
  assert.deepEqual(transferHints(known, line, [part]), { waiting: [side], coded: [] });
  assert.deepEqual(transferHints(known, line, [{ ...part, pays: { transfer: '120', other: 'w' } }]), none);
  assert.deepEqual(transferHints({ ...known, documents: [bill] }, line, [part]), none);
  assert.deepEqual(transferHints({ ...known, documents: [bill] }, line, [{ ...part, pays: { transfer: '120' } }]), { waiting: [side], coded: [] });
  assert.deepEqual(transferHints(known, line, [part, part]), none);
  const alone = { ...known, transfers: { ...transfers, waiting: [] } };
  assert.deepEqual(transferHints(alone, line, [part]), { waiting: [], coded });
  assert.deepEqual(transferHints({ ...alone, alike }, line, [part]), none);
  assert.deepEqual(transferHints(alone, line, [{ ...part, again: { date: alike.date, text: alike.text } }]), none);
});

test('an offer is the one to start on only when it is the only one on an untouched form', () => {
  const side = { line: 'w', account: '120', date: '2026-03-10' };
  const known: CodingChoices = { ...choices, accounts: [{ code: '400', name: 'Power', type: 'expense', role: null }], last: null, transfers: { accounts: [], waiting: [], coded: [] } };
  const line = { id: 'l', amount: -500n, currency: 'NZD', decimals: 2, text: 'Coast Power MAR', date: '2026-03-12' };
  const part = { find: '', pays: undefined, tax: '', reason: '', supplyInfo: '' as const, amount: '', settles: '', payout: '', taken: '', fee: '', feeAccount: '' };
  const alike = { account: '400', date: '2026-02-12', text: 'Coast Power FEB' };
  const bill = { id: 'b', kind: 'bill' as const, number: 'B-1', party: 'Coast Power', date: '2026-03-01', outstanding: { amount: '500', currency: 'NZD' } };
  const billed = [{ id: 'i', number: 'B-9', account: '400', total: { amount: '-500', currency: 'NZD' } }];
  const waiting = (...sides: (typeof side)[]) => ({ accounts: [], waiting: sides, coded: [] });
  assert.equal(soleOffer(known, line, [part]), undefined);
  assert.equal(soleOffer({ ...known, documents: [bill] }, line, [part]), 'match');
  assert.equal(soleOffer({ ...known, documents: [bill, { ...bill, id: 'c' }] }, line, [part]), undefined);
  const told = { ...known, transfers: waiting(side), documents: [bill, { ...bill, id: 'c', party: 'Rimu' }] };
  assert.deepEqual(transferHints(told, { ...line, text: 'Coast Power' }, [part]).waiting, []);
  assert.equal(soleOffer({ ...known, alike }, line, [part]), 'earlier');
  assert.equal(soleOffer({ ...known, transfers: waiting(side) }, line, [part]), 'move');
  assert.equal(soleOffer({ ...known, transfers: waiting(side, { ...side, line: 'x' }) }, line, [part]), undefined);
  const numbered = { ...line, text: 'Coast Power B-9' };
  assert.equal(soleOffer({ ...known, billed } as CodingChoices, numbered, [part]), undefined);
  assert.equal(soleOffer({ ...known, alike, billed } as CodingChoices, numbered, [part]), undefined);
  assert.equal(soleOffer({ ...known, alike }, line, [{ ...part, find: 'x' }]), undefined);
  assert.equal(soleOffer({ ...known, documents: [bill] }, line, [part, part]), undefined);
});

test('a share typed in the first of two parts becomes the amount to the cent, and the last part takes the rest', async () => {
  const { entry, ready } = await opened(undefined, -24155n);
  const amounts = () => ready().parts.map(({ amount }) => amount);
  entry.split();
  entry.change(1, { amount: '1' });
  entry.change(0, { amount: ' 70 % ' });
  entry.share();
  assert.deepEqual(amounts(), ['169.09', '72.46']);
  assert.equal(ready().parts[0]?.share, '70 %');
  entry.change(0, { amount: '100' });
  assert.deepEqual([amounts(), ready().parts[0]?.share], [['100', '141.55'], undefined]);
});

test('a share of up to four decimals books amounts, never the share', async () => {
  const { entry, sent, ready } = await opened(undefined, 30000n);
  entry.split();
  entry.change(1, { pays: { account: '4000' } });
  entry.change(0, { pays: { account: '4000' }, amount: '33.3333%' });
  entry.share();
  assert.deepEqual(ready().parts.map(({ amount }) => amount), ['100.00', '200.00']);
  entry.change(0, { amount: '70%' });
  entry.share();
  await entry.go();
  assert.deepEqual((sent.at(-1)![1] as { parts: unknown }).parts, [{ account: '4000', amount: '210.00' }, { account: '4000', amount: '90.00' }]);
});

test('a part in another currency takes no share, and text that is not a share is left as typed', async () => {
  const { entry, ready } = await opened(undefined, 30000n);
  entry.split();
  const first = ready().parts[0]!;
  assert.deepEqual(['', 'home', 'USD'].map((payout) => takesShare({ ...first, payout })), [true, true, false]);
  entry.change(0, { pays: { document: 'a', currency: 'USD' }, amount: '70%' });
  entry.share();
  assert.equal(ready().parts[0]?.amount, '70%');
  for (const text of ['33.33333%', '%', '70%%']) {
    entry.change(0, { pays: { account: '4000' }, amount: text });
    entry.share();
    assert.deepEqual([ready().parts[0]?.amount, ready().problems], [text, []]);
  }
});

test('a number is taken as a share when asked, once, and anything else is refused in words', async () => {
  const { entry, ready } = await opened(undefined, -24150n);
  entry.split();
  entry.change(0, { amount: ' 70 ' });
  entry.share(true);
  entry.share(true);
  assert.deepEqual([ready().parts.map(({ amount }) => amount), ready().parts[0]?.share, ready().problems], [['169.05', '72.45'], '70%', []]);
  entry.change(0, { amount: '50%' });
  entry.share(true);
  assert.equal(ready().parts[0]?.amount, '120.75');
  for (const text of ['', 'ten', '241.50']) {
    entry.change(0, { amount: text });
    entry.share(true);
    assert.deepEqual([ready().parts[0]?.amount, ready().problems], [text, ['A share is more than 0% and less than 100%.']]);
  }
});

test('a share of nothing or of the whole or more is refused in words, when typed and when sent', async () => {
  const { entry, sent, ready } = await opened();
  entry.split();
  for (const share of ['0%', '100%', '100.5%', '0.0001%', '99.9999%']) {
    entry.change(0, { pays: { account: '4000' }, amount: share });
    entry.share();
    assert.deepEqual([ready().parts[0]?.amount, ready().problems], [share, ['A share is more than 0% and less than 100%.']]);
  }
  await entry.go();
  assert.deepEqual(ready().problems, ['A share is more than 0% and less than 100%.']);
  assert.equal(sent.length, 1);
});

test('an earlier line split in two is offered, and pressed fills both accounts with the same shares', async () => {
  const split = { date: '2026-02-12', text: 'Coast Power FEB', parts: [{ account: '400', amount: '16909' }, { account: '880', amount: '7246' }] };
  const accounts = [{ code: '400', name: 'Power', type: 'expense', role: null }, { code: '880', name: 'Drawings', type: 'equity', role: null }];
  const offering: CodingChoices = { ...choices, registered: false, taxCodes: [], accounts, last: null, split };
  const { entry, ready } = await opened((path) => (path.endsWith('choices') ? [200, offering] : undefined), -30001n);
  const line = { id: 'l', amount: -30001n, currency: 'NZD', decimals: 2, text: 'Coast Power MAR', date: '2026-03-12' };
  assert.equal(offered(offering, line, ready().parts)?.account, '70% 400 Power, 30% 880 Drawings');
  entry.repeat();
  assert.deepEqual(ready().parts.map(({ find, amount, share }) => [find, amount, share]), [['400 Power', '210.01', '70%'], ['880 Drawings', '90.00', undefined]]);
  assert.equal(offered(offering, line, ready().parts), undefined);
  const third = { ...split, parts: [{ account: '400', amount: '100' }, { account: '880', amount: '200' }] };
  const empty = (await opened((path) => (path.endsWith('choices') ? [200, offering] : undefined), -30001n)).ready().parts;
  assert.equal(offered({ ...offering, split: third }, line, empty)?.account, '33.3% 400 Power, 66.7% 880 Drawings');
});

test('an earlier split offers only two parts that can be picked, keeps their tax codes and repeats an uneven share to the cent', async () => {
  const taxCodes = ['standard_purchase', 'outside'].map((code) => ({ code, label: code, direction: 'purchase' as const, supplyInfo: false, reasons: [] }));
  const accounts = [{ code: '400', name: 'Power', type: 'expense', role: null }, { code: '880', name: 'Drawings', type: 'equity', role: null }];
  const parts = [{ account: '400', tax: 'standard_purchase', amount: '1000000' }, { account: '880', tax: 'outside', amount: '2000000' }];
  const offering: CodingChoices = { ...choices, registered: true, taxCodes, accounts, last: null };
  const line = { id: 'l', amount: -3000000n, currency: 'NZD', decimals: 2, text: 'Coast Power MAR', date: '2026-03-12' };
  const empty = (await opened((path) => (path.endsWith('choices') ? [200, offering] : undefined), line.amount)).ready().parts;
  const split = (of: typeof parts) => offered({ ...offering, split: { date: '2026-02-12', text: 'Coast Power FEB', parts: of } }, line, empty);
  assert.deepEqual(split(parts)?.filled.map(({ tax, amount }) => [tax, amount]), [['standard_purchase', '10000.00'], ['outside', '0.00']]);
  assert.equal(split(parts)?.account, '33.33% 400 Power, 66.67% 880 Drawings');
  assert.equal(split(parts)?.filled[0]?.share, undefined);
  const one = { account: '400', date: '2026-02-12', text: 'Coast Power FEB' };
  assert.equal(offered({ ...offering, alike: one, split: { ...one, parts } }, line, empty)?.account, '400 Power');
  const number = { ...offering, split: { ...one, parts: [{ account: '400', amount: 1 }] } };
  await assert.rejects(codingChoices({ get: async () => number } as unknown as Parameters<typeof codingChoices>[0], 'l'));
  assert.equal(split([parts[0]!]), undefined);
  assert.equal(split([...parts, parts[0]!]), undefined);
  assert.equal(split([parts[0]!, { ...parts[1]!, account: '999' }]), undefined);
});

test('money paid out that is neither a sale nor a purchase reads without a minus', () => {
  const row = (code: string, tax: string, net: string) => ({ code, tax, net });
  assert.equal(taxedText('Outside GST', row('outside', '0', '-80000'), true, 2), 'Outside GST: 0.00 tax on 800.00');
  assert.equal(taxedText('Exempt', row('exempt', '0', '-80000'), true, 2), 'Exempt: 0.00 tax on 800.00');
  assert.equal(taxedText('Outside GST', row('outside', '0', '80000'), false, 2), 'Outside GST: 0.00 tax on 800.00');
  assert.equal(taxedText('Purchase with GST', row('standard_purchase', '1500', '10000'), true, 2), 'Purchase with GST: 15.00 tax on 100.00');
  assert.equal(taxedText('Sale with GST', row('standard_sale', '-300', '-2000'), true, 2), 'Sale with GST: −3.00 tax on −20.00');
});

test('a booking still on its way is waited for, and asking again never books', async () => {
  let waiting = true;
  const { entry, sent, ready } = await opened((path) => (waiting && path.endsWith('plan') ? refusal(409, { code: 'unsettled' }) : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.deepEqual([ready().waiting, ready().problems], [true, ['The booking before it is still on its way to the ledger. Try again in a moment.']]);
  waiting = false;
  assert.equal(await entry.go(), 'stays');
  assert.deepEqual([ready().waiting, ready().plan?.plan], [false, 'seen']);
  assert.equal(sent.filter(([path]) => path.endsWith('/coding')).length, 0);
});

test('a booking refused as still on its way drops the plan, so asking again only previews', async () => {
  const { entry, sent, ready } = await opened((path) => (path.endsWith('/coding') ? refusal(409, { code: 'unsettled' }) : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(await entry.go(), 'stays');
  assert.deepEqual([ready().waiting, ready().plan], [true, undefined]);
  await entry.go();
  assert.equal(sent.filter(([path]) => path.endsWith('/coding')).length, 1);
});

test('a refusal with anything else in it is not waited for', async () => {
  const { entry, ready } = await opened((path) => (path.endsWith('plan') ? refusal(409, { code: 'unsettled' }, { code: 'no_rate' }) : undefined));
  entry.change(0, { pays: { account: '4000' } });
  await entry.go();
  assert.equal(ready().waiting, false);
});

const booked = {
  ...choices,
  registered: true,
  taxCodes: [{ code: 'standard_purchase', direction: 'purchase', label: 'GST on purchases', supplyInfo: true, reasons: [] }],
  accounts: [{ code: '4000', name: 'Materials' }, { code: '4100', name: 'Tools' }],
};

test('a coding taken back fills the form as it was, and nothing is booked by that', async () => {
  const earlier = {
    payee: 'Vale',
    note: 'half each',
    parts: [
      { account: '4000', name: 'Materials', amount: '-300', tax: 'standard_purchase', supplyInfo: 'held' },
      { account: '4100', name: 'Tools', amount: '-200', tax: 'standard_purchase' },
    ],
  };
  const { entry, sent, ready } = await opened((path) => (path.endsWith('choices') ? [200, { ...booked, earlier }] : undefined), -500n);
  const { parts, payee, note } = ready();
  assert.deepEqual(parts.map((part) => [part.find, part.amount, part.tax, part.supplyInfo]), [['4000 Materials', '3.00', 'standard_purchase', 'held'], ['4100 Tools', '2.00', 'standard_purchase', '']]);
  assert.deepEqual([payee, note, sent.length], ['Vale', 'half each', 1]);
  await entry.go();
  assert.deepEqual(sent.at(-1)?.[1], {
    parts: [
      { account: '4000', amount: '-3.00', tax: 'standard_purchase', supplyInfo: 'held' },
      { account: '4100', amount: '-2.00', tax: 'standard_purchase' },
    ],
    contact: { name: 'Vale' },
    note: 'half each',
  });
});

test('what cannot be chosen now is left empty and named', async () => {
  const earlier = { payee: null, note: null, parts: [{ account: '4200', name: 'Freight', amount: '-500', tax: 'gone_code' }, { document: 'x', kind: 'bill', number: 'HH-1', amount: '-100' }] };
  const all = { ...booked, earlier };
  const found = fromEarlier(all as unknown as CodingChoices, { id: 'b', amount: -600n, currency: 'NZD', decimals: 2, text: '', date: '2026-03-12' })!;
  assert.deepEqual(found.parts.map((part) => [part.pays, part.tax, part.amount]), [[undefined, '', '5.00'], [undefined, '', '1.00']]);
  assert.deepEqual(found.lost, ['account 4200 Freight', 'GST code gone_code', 'bill HH-1']);
  assert.equal(earlierText(earlier, found.lost, 'UTC', 2026), 'Filled in from the coding that was taken back. Left empty, as they cannot be chosen now: account 4200 Freight, GST code gone_code, bill HH-1.');
});

test('a transfer fills with the side it answered, and a reason no longer offered is named', () => {
  const all = {
    ...booked,
    transfers: { accounts: [{ code: '1010', name: 'Savings', currency: 'NZD' }], waiting: [], coded: [] },
    earlier: { payee: null, note: null, parts: [{ transfer: '1010', name: 'Savings', amount: '-500', other: 'line-z' }, { account: '4000', name: 'Materials', amount: '-100', tax: 'standard_purchase', reason: 'gone_reason' }] },
  };
  const found = fromEarlier(all as unknown as CodingChoices, { id: 'b', amount: -600n, currency: 'NZD', decimals: 2, text: '', date: '2026-03-12' })!;
  assert.deepEqual(found.parts.map((part) => [part.pays, part.tax, part.reason]), [[{ transfer: '1010', other: 'line-z' }, '', ''], [{ account: '4000' }, 'standard_purchase', '']]);
  assert.deepEqual(found.lost, ['GST reason gone_reason']);
});

test('a bill still to pay fills with what is owed on it, and a reason still offered is kept', () => {
  const bill = { id: 'x', kind: 'bill', number: 'HH-1', party: 'Harbour Hardware', date: '2026-03-01', outstanding: money('100') };
  const gst = { code: 'standard_purchase', direction: 'purchase', label: 'GST on purchases', supplyInfo: true, reasons: [{ code: 'kept_reason', label: 'Kept' }] };
  const earlier = { payee: null, note: null, parts: [{ document: 'x', kind: 'bill', number: 'HH-1', amount: '-100' }, { account: '4000', name: 'Materials', amount: '-500', tax: 'standard_purchase', reason: 'kept_reason', supplyInfo: 'not_held' }] };
  const all = { ...booked, taxCodes: [gst], documents: [bill], earlier };
  const found = fromEarlier(all as unknown as CodingChoices, { id: 'b', amount: -600n, currency: 'NZD', decimals: 2, text: '', date: '2026-03-12' })!;
  assert.deepEqual(found.parts.map((part) => [part.pays, part.tax, part.reason, part.supplyInfo]), [[{ document: 'x' }, '', '', ''], [{ account: '4000' }, 'standard_purchase', 'kept_reason', 'not_held']]);
  assert.deepEqual(found.lost, []);
});

test('a refused coding says when and why, in the words of Refused bookings', () => {
  const refused = { at: '2026-03-11T23:30:00.000Z', refusal: 'PERIOD_LOCKED books are locked through 2026-03-31' };
  assert.equal(
    earlierText({ refused, payee: null, note: null, parts: [] }, [], 'Pacific/Auckland', 2026),
    'Refused on 12 Mar: the period is closed, up to 31 Mar. Filled in from the coding that was refused.',
  );
});

test('what was typed since wins over the coding taken back', async () => {
  const typed = new Map<string, Typed>();
  const earlier = { payee: 'Vale', note: 'half each', parts: [{ account: '4000', name: 'Materials', amount: '-500' }] };
  const respond = (path: string): [number, unknown] | undefined => (path.endsWith('choices') ? [200, { ...booked, earlier }] : undefined);
  const first = await opened(respond, -500n, typed);
  first.entry.describe({ payee: 'Moss', note: '' });
  const again = await opened(respond, -500n, typed);
  assert.deepEqual([again.ready().payee, again.ready().note], ['Moss', '']);
});

test('an earlier coding not as agreed stops the form, and one that cannot be filled in says so', async () => {
  const earlier = { payee: null, note: null, parts: [{ document: 'x', amount: '-500' }] };
  const { entry } = await opened((path) => (path.endsWith('choices') ? [200, { ...booked, earlier }] : undefined), -500n);
  assert.equal(entry.state().kind, 'failed');
  assert.equal(earlierText({ payee: null, note: null }, [], 'UTC', 2026), 'What was taken back cannot be filled in here: choose it again.');
});

const earlierLine = { id: 'b', amount: -700n, currency: 'NZD', decimals: 2, text: '', date: '2026-03-12' };
const coded = (parts: object[], more: object = {}) => ({ ...booked, ...more, earlier: { payee: null, note: null, parts } }) as unknown as CodingChoices;
const materials = { account: '4000', name: 'Materials', tax: 'standard_purchase' };
const tools = { account: '4100', name: 'Tools', tax: 'standard_purchase' };
const amounts = (all: CodingChoices) => fromEarlier(all, earlierLine)!.parts.map(({ amount }) => amount);

test('one part takes the amount the line has now, and a split is kept with what is left over said', () => {
  const one = coded([{ ...materials, amount: '-600' }]);
  assert.deepEqual(amounts(one), ['7.00']);
  assert.equal(changedText(leftByChange(one, earlierLine, fromEarlier(one, earlierLine)!.parts), 2), 'The bank changed this line since.');
  const same = coded([{ ...materials, amount: '-700' }]);
  assert.equal(changedText(leftByChange(same, earlierLine, fromEarlier(same, earlierLine)!.parts), 2), '');
  const two = coded([{ ...materials, amount: '-400' }, { ...tools, amount: '-200' }]);
  const { parts } = fromEarlier(two, earlierLine)!;
  assert.deepEqual(amounts(two), ['4.00', '2.00']);
  assert.equal(changedText(leftByChange(two, earlierLine, parts), 2), 'The bank changed this line since. The parts do not add up to the line: 1.00 is left.');
  assert.equal(changedText(leftByChange(two, earlierLine, [parts[0]!, { ...parts[1]!, amount: '5.00' }]), 2), 'The bank changed this line since. The parts do not add up to the line: 2.00 too much.');
  assert.equal(leftByChange(two, earlierLine, [parts[0]!, { ...parts[1]!, amount: '3.00' }]), 0n);
  assert.equal(earlierFocus(two, earlierLine, parts), '.shared input');
  assert.equal(leftByChange(two, earlierLine, [parts[0]!, { ...parts[1]!, amount: 'ten' }]), 0n, 'still said to be changed, with no figure');
  const received = coded([{ ...materials, amount: '400' }, { ...tools, amount: '200' }]);
  const into = { ...earlierLine, amount: 700n };
  assert.equal(leftByChange(received, into, fromEarlier(received, into)!.parts), 100n);
  assert.deepEqual(fromEarlier(coded([{ ...materials, amount: '600' }]), into)!.parts.map(({ amount }) => amount), ['7.00']);
});

test('the first empty field is where the focus goes, and only a refused coding starts at the button', () => {
  const lost = coded([{ ...materials, amount: '-500' }, { account: '4200', name: 'Freight', amount: '-200' }]);
  assert.equal(earlierFocus(lost, earlierLine, fromEarlier(lost, earlierLine)!.parts), '[data-part="1"] .pays input');
  const code = coded([{ ...materials, amount: '-500' }, { ...tools, tax: 'import_tax', amount: '-200' }]);
  assert.equal(earlierFocus(code, earlierLine, fromEarlier(code, earlierLine)!.parts), '[data-part="1"] .tax');
  assert.deepEqual(fromEarlier(code, earlierLine)!.lost, ['GST code GST on imported goods']);
  const claimed = { taxCodes: [{ code: 'claimed', label: 'Claimed', direction: 'purchase', reasons: [{ code: 'private', label: 'Private' }], supplyInfo: false }] };
  const why = coded([{ ...materials, tax: 'claimed', reason: 'gone', amount: '-700' }], claimed);
  assert.equal(earlierFocus(why, earlierLine, fromEarlier(why, earlierLine)!.parts), '[data-part="0"] .reason');
  const whole = coded([{ ...materials, amount: '-700' }]);
  const { parts } = fromEarlier(whole, earlierLine)!;
  assert.equal(earlierFocus(whole, earlierLine, parts), '.pays input');
  const refused = { ...whole, earlier: { ...whole.earlier!, refused: { at: '2026-03-11T00:00:00.000Z', refusal: null } } };
  assert.equal(earlierFocus(refused, earlierLine, parts), 'button[type="submit"]');
});

test('the other side of a transfer, and a refusal with no reason, open with words that make sense', () => {
  const all = coded([{ transfer: '1010', name: 'Savings', amount: '-700', other: 'line-z' }], { transfers: { accounts: [{ code: '1010', name: 'Savings', currency: 'NZD' }], waiting: [], coded: [] } });
  const found = fromEarlier(all, earlierLine)!;
  assert.deepEqual([found.parts[0]!.pays, found.lost], [{ transfer: '1010', other: 'line-z' }, []]);
  assert.equal(earlierText(all.earlier!, found.lost, 'UTC', 2026), 'Filled in from the coding that was taken back.');
  assert.equal(
    earlierText({ ...all.earlier!, refused: { at: '2026-03-11T00:00:00.000Z', refusal: null } }, found.lost, 'UTC', 2026),
    'Refused on 11 Mar: the ledger did not take it. Filled in from the coding that was refused.',
  );
});
