import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import type { ErrorDetail } from '../../../../../libs/web/src/errors.ts';
import { ApproveStore } from './approve-state.ts';
import { notApproved, rateToAdd, taxed, warned } from './approve-texts.ts';
import { draftRow, draftView, goneDraft, mayApprove, mayDiscard } from './draft-view.ts';
import { approveDraft, approving, becameOfDraft, discardDraft, oneDraft, type BillDraft } from './drafts-api.ts';
import { DraftsStore, type Drafts } from './drafts-state.ts';

type Ready = Extract<Drafts, { kind: 'ready' }>;

const books = { currency: 'NZD', decimals: 2, today: '2026-08-10' };
const line = { description: null, account: null, amount: null, taxCode: null, tax: null };
const empty: BillDraft = { id: 'd', revision: 1, supplier: null, number: null, date: null, dueDate: null, currency: null, reference: null, note: null, lines: [] };
const full: BillDraft = {
  ...empty,
  supplier: 'Harbour Supplies',
  number: 'HS-77',
  date: '2026-07-01',
  lines: [
    { ...line, account: '5000', amount: '11500', taxCode: 'standard_purchase', tax: '1500' },
    { ...line, description: 'Delivery', account: '9999', amount: '-500' },
    line,
  ],
};

const answering = (...bodies: unknown[]) => {
  const asked: string[] = [];
  const api = new Api(async (path) => {
    asked.push(String(path));
    return new Response(JSON.stringify(bodies.shift()), { headers: { 'content-type': 'application/json' } });
  });
  return { api, asked };
};

test('a draft shows its lines with account names, tax words and a total of what is filled in', () => {
  const shown = draftView(full, new Map([['5000', 'Purchases']]), books);
  assert.equal(shown.title, 'Draft bill HS-77 Harbour Supplies');
  assert.deepEqual([shown.totalName, shown.total], ['Total so far NZD', '110.00']);
  assert.equal(draftView({ ...full, lines: full.lines.slice(0, 2) }, new Map(), books).totalName, 'Total NZD');
  assert.deepEqual(shown.lines, [
    { what: 'Purchases', under: '5000 Purchases, Purchase with GST, tax 15.00', amount: '115.00' },
    { what: 'Delivery', under: '9999', amount: '−5.00' },
    { what: 'No description', under: 'No account', amount: 'No amount' },
  ]);
  assert.deepEqual(shown.about.map(({ label, value }) => `${label}: ${value}`), ['Supplier: Harbour Supplies', 'Bill number: HS-77', 'Bill date: 1 Jul', 'Due: No due date']);
});

test('what a draft does not have yet is said, and a foreign total carries its currency', () => {
  assert.deepEqual(draftRow({ ...empty, file: null }, books), { id: 'd', name: 'No supplier yet', number: 'No number', day: 'Not given', under: 'No number, no date', total: 'Not given', file: null });
  assert.equal(draftRow({ ...empty, file: 'receipt.pdf' }, books).file, 'receipt.pdf');
  const foreign = { ...full, currency: 'USD' };
  assert.equal(draftRow({ ...foreign, file: null }, books).total, '110.00 USD');
  const shown = draftView(foreign, new Map(), books);
  assert.deepEqual([shown.totalName, shown.total], ['Total so far', '110.00 USD']);
  assert.equal(draftView({ ...empty, currency: 'USD' }, new Map(), books).totalName, 'Total USD');
  assert.equal(draftRow({ ...full, currency: 'XAU', file: null }, books).total, 'Unreadable');
});

test('an answer that is not a draft is refused', async () => {
  for (const wrong of [{ ...full, revision: '1' }, { ...full, lines: [{ ...line, amount: 115 }] }, { ...full, supplier: 4 }, { ...full, lines: [{ ...line, amount: '1.5' }] }, { ...full, lines: [{ ...line, tax: '1'.repeat(16) }] }, { ...full, lines: [{ ...line, amount: '1'.repeat(16) }] }, {}]) {
    await assert.rejects(oneDraft(answering({ repeated: false, ...wrong }).api, 'd'), (error) => error instanceof ApiError && error.code === 'bad_answer');
  }
  for (const wrong of [full, { ...full, repeated: 'yes' }]) {
    await assert.rejects(oneDraft(answering(wrong).api, 'd'), (error) => error instanceof ApiError && error.code === 'bad_answer');
  }
});

test('more drafts are read after the ones shown, from where the last page stopped', async () => {
  const { api, asked } = answering({ drafts: [{ ...full, file: null }], next: 'a b' }, { drafts: [{ ...empty, id: 'e', file: 'receipt.pdf' }], next: null });
  const store = new DraftsStore(api);
  await store.load();
  await store.more();
  assert.deepEqual((store.list() as Ready).drafts.map(({ id }) => id), ['d', 'e']);
  assert.deepEqual(asked, ['/api/purchases/drafts', '/api/purchases/drafts?after=a+b']);
});

test('a list whose file name is not text is refused', async () => {
  const store = new DraftsStore(answering({ drafts: [{ ...full, file: 4 }], next: null }).api);
  await store.load();
  assert.equal(store.list().kind, 'failed');
});

test('a page that cannot be read says so, and keeps the drafts already shown', async () => {
  const { api } = answering({}, { drafts: [{ ...full, file: null }], next: 'n' }, {});
  const store = new DraftsStore(api);
  await store.load();
  assert.equal(store.list().kind, 'failed');
  await store.load();
  await store.more();
  const list = store.list() as Ready;
  assert.deepEqual([list.drafts.length, list.next, (list.more as ApiError).code], [1, 'n', 'bad_answer']);
});

test('discarding is offered only with the permission, and asks for the draft by its id', async () => {
  assert.deepEqual([mayDiscard(['purchases.drafts.write']), mayDiscard(['purchases.read']), mayDiscard(undefined)], [true, false, false]);
  const { api, asked } = answering({});
  await discardDraft(api, 'a/b');
  assert.deepEqual(asked, ['/api/purchases/drafts/a%2Fb/discard']);
});

test('approving is offered only with its permission, and sends what was looked at', async () => {
  assert.deepEqual([mayApprove(['purchases.drafts.approve']), mayApprove(['purchases.drafts.write']), mayApprove(undefined)], [true, false, false]);
  const sent: unknown[] = [];
  const api = new Api(async (path, init) => {
    sent.push([String(path), JSON.parse(String(init.body))]);
    return new Response(JSON.stringify(sent.length === 1 ? { id: 'b' } : {}), { headers: { 'content-type': 'application/json' } });
  });
  assert.equal(await approveDraft(api, 'd', approving(2, 'held', 'a second delivery')), 'b');
  await assert.rejects(approveDraft(api, 'd', approving(3, '', null)), { code: 'bad_answer' });
  assert.deepEqual(sent, [
    ['/api/purchases/drafts/d/approve', { revision: 2, supplyInfo: 'held', anyway: 'a second delivery' }],
    ['/api/purchases/drafts/d/approve', { revision: 3 }],
  ]);
});

test('a refused approval is said in plain words', () => {
  const refused = (code: string, details: ErrorDetail[] = [], status = 400) => notApproved(new ApiError(status, code, 'r', details), { currency: 'GBP', dated: '3 Jul' });
  const detail = (code: string, more: Partial<ErrorDetail> = {}) => ({ code, ...more }) as ErrorDetail;
  assert.deepEqual(refused('refused', [detail('account', { row: 2 }), detail('supply_info'), detail('not-built', { column: 'currency' }), detail('new_one', { row: 1 })]).said, [
    'Line 2 has no account a bill can use.',
    'Say whether you hold the tax invoice.',
    'A bill in GBP cannot be booked. Bills in EUR, USD and the currency of your books can.',
    'Line 1 could not be accepted.',
  ]);
  assert.deepEqual(refused('refused', [detail('likely_coded', { value: 'l' }), detail('likely_bill', { value: 'b' })]).twice, [
    { text: 'A bank line around this date is already coded as a purchase of the same amount.' },
    { text: 'This supplier has another bill for the same amount.', bill: 'b' },
  ]);
  assert.deepEqual(refused('refused', [detail('supply_info'), detail('likely_bill', { value: 'b' })]), { changed: false, said: ['Say whether you hold the tax invoice.'], twice: [] });
  assert.deepEqual(refused('conflict', [detail('bill_exists')], 409).said, ['This supplier already has a bill with this number. Open it under Bills, and change the number only if this is a different bill.']);
  assert.equal(refused('conflict', [], 409).changed, true);
  assert.deepEqual(refused('forbidden', [], 403).said, ['You are not allowed to approve bills.']);
  assert.deepEqual(refused('unavailable', [], 503).said, ['It may not have been approved. Press Approve again: a bill is only booked once.']);
});

test('every refusal approving can give has words of its own', () => {
  const codes = [
    'supplier', 'number', 'date', 'before_opening', 'due_date', 'lines', 'total', 'bill_exists', 'supply_info', 'account', 'amount',
    'not-registered', 'tax_code', 'unknown-tax-code', 'tax-reason', 'tax_amount', 'not-built', 'filing-months', 'month',
    'no_chart', 'no_books', 'no_role', 'no_rate', 'too_large', 'likely_coded', 'likely_bill', 'period_locked', 'book_on',
  ];
  for (const code of codes) {
    const { said, twice } = notApproved(new ApiError(400, 'refused', 'r', [{ code }]), { currency: 'USD', dated: '3 Jul' });
    assert.doesNotMatch([...said, ...twice.map(({ text }) => text)].join(), /^$|could not be accepted/, code);
  }
});

test('a refusal over the exchange rate names the currency and the day', () => {
  const error = new ApiError(400, 'refused', 'r', [{ code: 'no_rate', column: 'currency' }]);
  assert.deepEqual(notApproved(error, { currency: 'USD', dated: '3 Jul' }).said, ['There is no exchange rate for USD on 3 Jul. Add the rate in Settings, Exchange rates.']);
  assert.equal(notApproved(error, { currency: 'USD', dated: '3 Jul' }).unrated, true);
});

const lookedAt = { id: 'd', revision: 2, currency: null } as BillDraft;

function twiceThen(sent: unknown[]) {
  return new Api(async (_path, init) => {
    sent.push(JSON.parse(String(init.body)));
    const refused = { error: { code: 'refused', message: 'refused', requestId: 'r', details: [{ code: 'likely_bill', value: 'b' }] } };
    return new Response(JSON.stringify(sent.length === 1 ? refused : { id: 'b2' }), { status: sent.length === 1 ? 400 : 200, headers: { 'content-type': 'application/json' } });
  });
}

test('Approve anyway asks for a note and sends nothing without one', async () => {
  const sent: unknown[] = [];
  const store = new ApproveStore(twiceThen(sent));
  assert.equal(await store.approve(lookedAt, '1 Jul', false), 'here');
  assert.equal(store.refusal()?.twice.length, 1);
  store.note.set('  ');
  assert.equal(await store.approve(lookedAt, '1 Jul', true), 'here');
  assert.deepEqual([store.unsaid(), sent.length], [true, 1]);
});

test('the second press sends the note', async () => {
  const sent: unknown[] = [];
  const store = new ApproveStore(twiceThen(sent));
  await store.approve(lookedAt, '1 Jul', false);
  store.note.set(' a second delivery ');
  assert.deepEqual(await store.approve(lookedAt, '1 Jul', true), { bill: 'b2' });
  assert.deepEqual(sent, [{ revision: 2 }, { revision: 2, anyway: 'a second delivery' }]);
});

test('a draft that is gone when approved is said to be gone', async () => {
  const api = new Api(async () => new Response(JSON.stringify({ error: { code: 'not_found', message: 'gone', requestId: 'r', details: [] } }), { status: 404, headers: { 'content-type': 'application/json' } }));
  assert.equal(await new ApproveStore(api).approve(lookedAt, '1 Jul', false), 'gone');
});

const planned = {
  date: '2026-07-01',
  dueDate: null,
  total: { amount: '11500', currency: 'NZD' },
  rate: null,
  contact: { id: null, name: 'Harbour Supplies' },
  entry: [{ code: '5000', name: 'Purchases', side: 'debit', amount: { amount: '10000', currency: 'NZD' } }],
  tax: [],
  warnings: [],
};

test('the preview asks what approving would book and books nothing', async () => {
  const sent: unknown[] = [];
  const store = new ApproveStore({
    post: (path: string, body: object) => {
      sent.push([path, body]);
      return Promise.resolve(planned);
    },
  } as unknown as Api);
  store.supply.set('held');
  assert.equal(await store.look(lookedAt, '1 Jul'), 'here');
  assert.deepEqual(sent, [[`/api/purchases/drafts/${lookedAt.id}/approve/plan`, { revision: lookedAt.revision, supplyInfo: 'held' }]]);
  assert.deepEqual(store.preview(), { kind: 'ready', plan: planned });
});

test('a preview that cannot be made says why, without saying anything was tried', async () => {
  const looked = async (answer: unknown) => {
    const store = new ApproveStore({ post: () => (answer instanceof ApiError ? Promise.reject(answer) : Promise.resolve(answer)) } as unknown as Api);
    const asked = await store.look(lookedAt, '1 Jul');
    return [asked, store.preview()];
  };
  const refusing = new ApproveStore({ post: () => Promise.reject(new ApiError(400, 'refused', 'r', [{ code: 'supply_info' }])) } as unknown as Api);
  assert.equal(refusing.blocked(), false);
  await refusing.look(lookedAt, '1 Jul');
  assert.equal(refusing.blocked(), true);
  assert.deepEqual(await looked(new ApiError(400, 'refused', 'r', [{ code: 'supply_info' }])), ['here', { kind: 'refused', said: ['Say whether you hold the tax invoice.'] }]);
  assert.deepEqual(await looked(new ApiError(409, 'conflict', 'r')), ['here', { kind: 'changed' }]);
  const [, unrated] = await looked(new ApiError(400, 'refused', 'r', [{ code: 'no_rate' }]));
  assert.equal((unrated as { unrated?: boolean }).unrated, true);
  const draft = { currency: 'USD', date: '2026-07-03' };
  assert.deepEqual(rateToAdd(true, draft, true), draft);
  assert.equal(rateToAdd(true, draft, false), null);
  assert.equal(rateToAdd(false, draft, true), null);
  assert.equal(notApproved(new ApiError(400, 'refused', 'r', [{ code: 'supply_info' }]), { currency: 'USD', dated: '3 Jul' }).unrated, undefined);
  assert.deepEqual(await looked(new ApiError(503, 'unavailable', 'r')), ['here', { kind: 'failed', reference: 'r' }]);
  for (const amount of [11500, '115.00', '1e3']) {
    const entry = [{ ...planned.entry[0], amount: { amount, currency: 'NZD' } }];
    const [, shown] = await looked({ ...planned, entry });
    assert.equal((shown as { kind: string }).kind, 'failed', String(amount));
  }
  assert.deepEqual(await looked(new ApiError(403, 'forbidden', 'r')), ['here', { kind: 'refused', said: [notApproved(new ApiError(403, 'forbidden', 'r'), { currency: null, dated: '1 Jul' }).said[0]] }]);
  assert.equal((await looked(new ApiError(404, 'not_found', 'r')))[0], 'gone');
});

test('the warnings of a preview read as the questions approving would ask', () => {
  assert.deepEqual(warned([{ code: 'likely_bill', value: 'b', message: 'm' }, { code: 'new_one', value: '', message: 'Check the rate.' }]), [
    { text: 'This supplier has another bill for the same amount.', bill: 'b' },
    { text: 'Check the rate.' },
  ]);
  const unnumbered = { code: 'likely_bill', on: `${new Date().getFullYear()}-07-02`, message: 'm' };
  const both = [{ ...unnumbered, value: 'b1' }, { ...unnumbered, value: 'b2' }];
  const said = 'This supplier has another bill for the same amount: bill of 2 Jul with no number.';
  const apart = [{ text: said, bill: 'b1' }, { text: `${said.slice(0, -1)} (2).`, bill: 'b2' }];
  assert.deepEqual(warned(both), apart);
  assert.deepEqual(notApproved(new ApiError(400, 'refused', 'r', both), { currency: 'NZD', dated: '3 Jul' }).twice, apart);
});

test('an older answer does not replace a newer one', async () => {
  const waiting: ((value: unknown) => void)[] = [];
  const store = new ApproveStore({ post: () => new Promise((resolve) => waiting.push(resolve)) } as unknown as Api);
  const first = store.look(lookedAt, '1 Jul');
  const second = store.look(lookedAt, '1 Jul');
  waiting[1]!(planned);
  waiting[0]!({ ...planned, date: '2026-06-01' });
  await Promise.all([first, second]);
  assert.deepEqual(store.preview(), { kind: 'ready', plan: planned });
});

test('choosing about the tax invoice takes back what approving was refused for', async () => {
  const store = new ApproveStore({ post: () => Promise.reject(new ApiError(400, 'refused', 'r', [{ code: 'supply_info' }])) } as unknown as Api);
  await store.approve(lookedAt, '1 Jul', false);
  assert.ok(store.refusal());
  store.chose('held');
  assert.equal(store.refusal(), null);
  assert.equal(store.supply(), 'held');
});

test('the tax of a bill in another currency names it', () => {
  const tax = (currency: string) => ({ row: 1, code: 'standard_purchase', net: { amount: '10000', currency }, tax: { amount: '1500', currency }, gross: { amount: '11500', currency } });
  assert.equal(taxed(tax('NZD'), 'NZD', 2), '15.00 tax on 100.00');
  assert.equal(taxed(tax('USD'), 'NZD', 2), 'USD 15.00 tax on USD 100.00');
});

test('a bill for a locked day is approved on the day the preview named', async () => {
  const sent: [string, object][] = [];
  const store = new ApproveStore({
    post: (path: string, body: object) => {
      sent.push([path, body]);
      return Promise.resolve(path.endsWith('/plan') ? { ...planned, moved: { bookedOn: '2026-08-01' } } : { id: 'b' });
    },
  } as unknown as Api);
  await store.look(lookedAt, '1 Jul');
  assert.deepEqual(await store.approve(lookedAt, '1 Jul', false), { bill: 'b' });
  assert.deepEqual(sent[1], [`/api/purchases/drafts/${lookedAt.id}/approve`, { revision: lookedAt.revision, bookOn: '2026-08-01' }]);
});

test('a lock that changed since the preview is said, and the preview is made again', async () => {
  let locked = false;
  const store = new ApproveStore({
    post: (path: string) => {
      if (path.endsWith('/plan')) return Promise.resolve(locked ? { ...planned, moved: { bookedOn: '2026-08-01' } } : planned);
      locked = true;
      return Promise.reject(new ApiError(400, 'refused', 'r', [{ code: 'period_locked', value: '2026-08-01' }]));
    },
  } as unknown as Api);
  await store.look(lookedAt, '1 Jul');
  assert.equal(await store.approve(lookedAt, '1 Jul', false), 'here');
  assert.deepEqual(store.moved(), { bookedOn: '2026-08-01' });
  assert.match(store.refusal()!.said[0]!, /now closed/);
});

test('a draft that is gone says what became of it', async () => {
  const none = { amount: '0', currency: 'NZD' };
  const money = { total: none, paid: none, credited: none, owing: none, notBooked: none, net: none, tax: none };
  const found = { id: 'gone', number: 'HS-1', party: 'Harbour Supplies', date: '2026-07-01', dueDate: null, sent: false, currency: 'NZD', decimals: 2, ...money, contact: null, lines: [], payments: [], credits: [], history: [], actions: [], voided: null, booking: { state: 'booked' } };
  const bill = { get: async (path: string) => (assert.equal(path, '/api/purchases/bills/gone'), found) } as unknown as Api;
  assert.equal(await becameOfDraft(bill, 'gone'), 'approved');
  const answering = (error: ApiError) => ({ get: async () => Promise.reject(error) }) as unknown as Api;
  assert.equal(await becameOfDraft(answering(new ApiError(404, 'not_found', '')), 'gone'), 'discarded');
  assert.equal(await becameOfDraft(answering(new ApiError(0, 'unanswered', '')), 'gone'), null);
  assert.deepEqual([goneDraft('approved').title, goneDraft('approved').approved], ['Bill approved', true]);
  assert.deepEqual([goneDraft('discarded').title, goneDraft('discarded').approved], ['Draft discarded', false]);
  assert.equal(goneDraft(null).said, 'This is no longer a draft: it was approved or discarded.');
});
