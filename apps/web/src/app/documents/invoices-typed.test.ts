import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { draftRow, mayApproveInvoices, mayDraftInvoices } from './draft-view.ts';
import { DraftsStore } from './drafts-state.ts';
import { invoiceDraftPage, oneInvoiceDraft, planInvoiceDraft } from './invoice-drafts-api.ts';
import { owedInBooks, warned } from './approve-texts.ts';
import { InvoiceApproveStore } from './invoice-approve-state.ts';
import { dueFrom, InvoiceFormStore, invoiceFields, paidLate, invoiceProblem, type InvoiceText } from './invoice-form-state.ts';
import { textOf } from './bill-draft.ts';
import { changedLine, forSales, needsReason } from './repeat-draft.ts';
import type { InvoiceDraftFields } from '../../../../../libs/api/src/routes.ts';

const line = { key: 1, description: 'Painting', account: '4000', taxCode: 'standard_sale', amount: '115.00', tax: null };
const typed: InvoiceText = { customer: ' Harbour Cafe ', date: '2026-12-20', dueDate: '2027-01-03', currency: 'NZD', moneyFrom: '', reference: '', note: '', lines: [line] };

test('an invoice falls due 14 days after its date, over a month and a year', () => {
  assert.deepEqual(['2026-12-20', '2028-02-20', '2026-07-01', ''].map((date) => dueFrom(date, 14)), ['2027-01-03', '2028-03-05', '2026-07-15', '']);
});

test('what was typed is sent as a sales draft, and refused in the words of an invoice', () => {
  assert.deepEqual(invoiceFields(typed, 'NZD', 2, true, ''), {
    customer: 'Harbour Cafe',
    date: '2026-12-20',
    dueDate: '2027-01-03',
    currency: 'NZD',
    reference: null,
    note: null,
    lines: [{ description: 'Painting', account: '4000', amount: '11500', taxCode: 'standard_sale', tax: null }],
  });
  assert.equal(invoiceFields({ ...typed, dueDate: '2026-12-19' }, 'NZD', 2, true, ''), 'The due date is before the invoice date.');
  const nothing = { ...typed, customer: '', date: '', lines: [{ ...line, description: '', account: '', taxCode: '', amount: '' }] };
  assert.equal(invoiceFields(nothing, 'NZD', 2, true, ''), 'Write something on the invoice first.');
  const asOpened = { ...nothing, date: '2026-12-20', dueDate: '2027-01-03', lines: [{ ...nothing.lines[0]!, account: '4000' }] };
  assert.equal(invoiceFields(asOpened, 'NZD', 2, true, '4000'), 'Write something on the invoice first.');
  assert.equal(invoiceFields({ ...asOpened, note: ' ', reference: ' ' }, 'NZD', 2, true, '4000'), 'Write something on the invoice first.');
  for (const one of [{ customer: 'Harbour Cafe' }, { note: 'Thank you' }, { reference: 'PO 7' }, { lines: [{ ...asOpened.lines[0]!, amount: '10' }] }]) assert.equal(typeof invoiceFields({ ...asOpened, ...one }, 'NZD', 2, true, '4000'), 'object');
  assert.equal(invoiceProblem({ status: 403 } as Parameters<typeof invoiceProblem>[0]), 'You are not allowed to write invoices.');
});

test('draft invoices are listed with their customer and total', async () => {
  const draft = { id: 'd', revision: 1, customer: 'Harbour Cafe', date: null, dueDate: null, currency: 'NZD', reference: null, note: null, lines: [{ description: null, account: null, amount: '11500', taxCode: null, tax: null }] };
  const store = new DraftsStore(new Api(async () => new Response(JSON.stringify({ drafts: [draft], next: null }), { headers: { 'content-type': 'application/json' } })), invoiceDraftPage);
  await store.load();
  const now = store.list();
  assert.equal(now.kind, 'ready');
  const row = draftRow((now as Extract<typeof now, { kind: 'ready' }>).drafts[0]!, { currency: 'NZD', decimals: 2, today: '2026-12-28' });
  assert.deepEqual([row.name, row.total], ['Harbour Cafe', '115.00']);
});

const books = { currency: 'NZD', decimals: 2, today: '2026-12-28' };
const saved = { id: 'd', revision: 3, customer: 'Harbour Cafe', date: '2026-12-20', dueDate: '2027-01-03', currency: 'NZD', reference: null, note: null, lines: [{ description: 'Painting', account: '4000', amount: '11500', taxCode: 'standard_sale', tax: null }] };
const offered = { registered: true, accounts: [{ code: '4000', role: null }, { code: '2300', role: 'gst' }], taxCodes: [{ code: 'standard_sale', direction: 'sale' }, { code: 'standard_purchase', direction: 'purchase' }] };

type Sent = { path: string; body: Record<string, unknown> };

const settings = { addressLines: [], email: '', phone: '', website: '', prefix: 'INV-', dueDays: 14 };

const server = (posted: (sent: Sent) => [number, unknown], stored = () => saved) => {
  const sent: Sent[] = [];
  const api = new Api(async (path, init) => {
    let [status, body]: [number, unknown] = [200, String(path).includes('choices') ? offered : String(path).includes('invoice-settings') ? settings : stored()];
    if (init?.method === 'POST') {
      sent.push({ path: String(path), body: JSON.parse(String(init.body)) });
      [status, body] = posted(sent.at(-1)!);
    }
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  return { api, sent };
};

const opened = async (api: Api) => {
  const store = new InvoiceFormStore(api, 'd', true);
  await store.load(books);
  return store;
};

test('a change is sent with the revision it was made on', async () => {
  const { api, sent } = server(() => [200, saved]);
  const store = await opened(api);
  store.change({ note: 'Thank you' });
  assert.equal(await store.save(), 'd');
  assert.deepEqual([sent[0]!.body['revision'], sent[0]!.body['note']], [3, 'Thank you']);
});

test('a change someone else got in before is not saved, and what they saved is shown', async () => {
  const stored = { ...saved };
  const { api } = server(() => [409, {}], () => stored);
  const store = await opened(api);
  store.change({ note: 'Thank you' });
  Object.assign(stored, { revision: 4, reference: 'Job 7' });
  assert.equal(await store.save(), null);
  assert.equal(store.text().reference, 'Job 7');
  assert.match((store.saving() as { problem: string }).problem, /by someone else/);
});

test('a new invoice saved again after a failure keeps its id', async () => {
  const { api, sent } = server(() => [503, {}]);
  const store = new InvoiceFormStore(api);
  await store.load(books);
  await store.customer('H');
  await store.save();
  await store.save();
  assert.equal(sent.length, 2);
  assert.equal(sent[0]!.body['id'], sent[1]!.body['id']);
});

test('an invoice offers what is sold, to those who may write one', () => {
  const choices = forSales(offered as unknown as Parameters<typeof forSales>[0]);
  assert.deepEqual([choices.accounts.map((each) => each.code), choices.taxCodes.map((each) => each.code)], [['4000'], ['standard_sale']]);
  assert.deepEqual([mayDraftInvoices(['sales.drafts.write']), mayDraftInvoices(['purchases.drafts.write']), mayDraftInvoices(undefined)], [true, false, false]);
});

test('the due date of a saved draft follows its date while it is the usual one', async () => {
  const store = await opened(server(() => [200, saved]).api);
  await store.date('2026-12-21');
  assert.equal(store.text().dueDate, '2027-01-04');
});

test('a new invoice is due the usual days after its date', async () => {
  const api = { get: async (path: string) => (path.includes('choices') ? offered : { ...settings, dueDays: 30 }) } as unknown as Api;
  const store = new InvoiceFormStore(api);
  await store.load(books);
  assert.equal(store.text().dueDate, '2027-01-27');
  await store.date('2027-02-01');
  assert.equal(store.text().dueDate, '2027-03-03');
});

test('the due date follows the invoice date until it is written by hand', async () => {
  const store = new InvoiceFormStore(server(() => [200, saved]).api);
  await store.load(books);
  await store.date('2027-02-20');
  assert.equal(store.text().dueDate, '2027-03-06');
  store.change({ dueDate: '2027-04-01' });
  await store.date('2027-03-01');
  assert.equal(store.text().dueDate, '2027-04-01');
});

test('books without GST send no code, and a draft discarded meanwhile is said', async () => {
  const unregistered = invoiceFields(typed, 'NZD', 2, false, '') as { lines: { taxCode: string | null }[] };
  assert.equal(unregistered.lines[0]!.taxCode, null);
  const { api } = server(() => [404, {}]);
  const store = await opened(api);
  store.change({ note: 'Thank you' });
  assert.equal(await store.save(), null);
  assert.equal(store.opened().kind, 'closed');
});

test('a discard of a draft already gone is done, and a failed one is said', async () => {
  let status = 503;
  const { api, sent } = server(() => [status, {}]);
  const store = await opened(api);
  assert.equal(await store.discard(), false);
  assert.match((store.saving() as { problem: string }).problem, /may or may not have been discarded/);
  status = 404;
  assert.equal(await store.discard(), true);
  assert.deepEqual(sent.map((each) => each.path), ['/api/sales/drafts/d/discard', '/api/sales/drafts/d/discard']);
});

test('a draft in a currency the books do not take is not changed here, and an answer of another shape is not read', async () => {
  const store = await opened(server(() => [200, saved], () => ({ ...saved, currency: 'JPY' })).api);
  assert.equal(store.opened().kind, 'closed');
  await assert.rejects(oneInvoiceDraft(server(() => [200, saved], () => ({ ...saved, customer: 7 }) as unknown as typeof saved).api, 'd'));
});

const money = (amount: string) => ({ amount, currency: 'NZD' });
const planned = {
  number: 'INV-0003',
  date: '2026-12-20',
  dueDate: '2027-01-03',
  total: money('11500'),
  rate: null,
  contact: { id: null, name: 'Harbour Cafe', email: '', addressLines: [] },
  entry: [{ code: '1200', name: 'Owed by customers', side: 'debit', amount: money('11500') }],
  tax: [],
  warnings: [],
  moved: { bookedOn: '2026-12-28' },
};

const approving = (approve: () => [number, unknown]) => {
  const posted: Sent[] = [];
  const store = new InvoiceApproveStore(new Api(async (path, init) => {
    let [status, body]: [number, unknown] = [200, saved];
    if (init?.method === 'POST') {
      posted.push({ path: String(path), body: JSON.parse(String(init.body)) });
      [status, body] = String(path).endsWith('plan') ? [200, planned] : approve();
    }
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }), 'd', () => '20 Dec');
  return { store, posted };
};

test('an invoice is approved at the revision shown, with the number and the day it was shown with', async () => {
  const { store, posted } = approving(() => [200, { id: 'd', number: 'INV-0003' }]);
  assert.equal(await store.approve(), undefined);
  await store.load();
  assert.equal(store.plan()?.number, 'INV-0003');
  assert.equal(await store.approve(), 'd');
  assert.deepEqual(posted, [
    { path: '/api/sales/drafts/d/approve/plan', body: { revision: 3 } },
    { path: '/api/sales/drafts/d/approve', body: { revision: 3, bookOn: '2026-12-28' } },
  ]);
});

test('the rate of an invoice in another currency and its day are shown before it is approved', async () => {
  const rate = { quoted: '1.6', quote: 'home_per_foreign', date: '2026-12-19', source: 'typed' };
  const store = new InvoiceApproveStore(new Api(async (_path, init) => new Response(JSON.stringify(init?.method === 'POST' ? { ...planned, rate } : saved), { headers: { 'content-type': 'application/json' } })), 'd', () => '20 Dec');
  await store.load();
  assert.deepEqual(store.plan()?.rate, rate);
});

test('a customer with no address or email is asked for one where the invoice is approved, and it is sent along', async () => {
  const posted: Sent[] = [];
  const refusal = (value?: string) => [400, { error: { code: 'refused', message: 'refused', requestId: 'r', details: [{ code: 'buyer_contact', column: 'customer', ...(value && { value }) }] } }] as const;
  const answered = (sender?: string) => new InvoiceApproveStore(new Api(async (path, init) => {
    let [status, body]: readonly [number, unknown] = [200, saved];
    if (init?.method === 'POST') {
      const sent = { path: String(path), body: JSON.parse(String(init.body)) as Record<string, unknown> };
      posted.push(sent);
      [status, body] = !sent.body['buyer'] ? refusal(sender) : sent.path.endsWith('plan') ? [200, planned] : [200, { id: 'd', number: 'INV-0003' }];
    }
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }), 'd', () => '20 Dec');
  const store = answered();
  await store.load();
  assert.deepEqual([store.asked(), store.plan(), store.buyer()], [true, undefined, undefined]);
  store.typeEmail(' ');
  store.typeAddress(' 1 High Street \n\nTown ');
  await store.again();
  assert.equal(store.asked(), true);
  assert.equal(await store.approve(), 'd');
  const buyer = { email: '', addressLines: ['1 High Street', 'Town'] };
  assert.deepEqual(posted.slice(1).map(({ body }) => body['buyer']), [buyer, buyer]);
  const sender = answered('from_sender');
  await sender.load();
  assert.equal(sender.asked(), false);
  const preview = sender.preview();
  assert.deepEqual(preview.kind === 'refused' && preview.said, ['A tax invoice this large shows the customer\u2019s address or email. This customer comes from another system: add one there, then approve.']);
});

test('a second invoice for the same amount is warned of by its date, with a way to it', () => {
  const found = warned([{ code: 'likely_invoice', value: 'i1', message: 'm', on: `${new Date().getFullYear()}-07-02` }]);
  assert.deepEqual(found, [{ text: 'This customer has another invoice for the same amount, dated 2 Jul.', invoice: 'i1' }]);
});

test('two presses send one approval, and a plan with no number is not shown', async () => {
  const { store, posted } = approving(() => [200, { id: 'd' }]);
  await store.load();
  assert.deepEqual(await Promise.all([store.approve(), store.approve()]), ['d', undefined]);
  assert.equal(posted.length, 2);
  const unnumbered = new InvoiceApproveStore(new Api(async (_path, init) =>
    new Response(JSON.stringify(init?.method === 'POST' ? { ...planned, number: undefined } : saved), { headers: { 'content-type': 'application/json' } })), 'd', () => '');
  await unnumbered.load();
  assert.deepEqual([unnumbered.preview().kind, unnumbered.plan()], ['failed', undefined]);
});

test('a refused approval asks for the plan again after a new lock, and stops on a changed or gone draft', async () => {
  const refused = (status: number, code: string): [number, unknown] => [status, { error: { code, message: 'm', requestId: 'r', details: status === 400 ? [{ code }] : [] } }];
  for (const [answer, kind, plans, pressable] of [[refused(400, 'period_locked'), 'ready', 2, true], [refused(409, 'conflict'), 'ready', 1, false], [refused(404, 'not_found'), 'gone', 1, true]] as const) {
    const { store, posted } = approving(() => answer);
    await store.load();
    await store.approve();
    assert.deepEqual([store.draft().kind, posted.filter(({ path }) => path.endsWith('plan')).length, store.plan() !== undefined], [kind, plans, pressable]);
  }
});

test('a draft that is gone is said to be gone', async () => {
  const store = new InvoiceApproveStore(new Api(async () =>
    new Response(JSON.stringify({ error: { code: 'not_found', message: 'm', requestId: 'r' } }), { status: 404, headers: { 'content-type': 'application/json' } })), 'd', () => '');
  await store.load();
  assert.equal(store.draft().kind, 'gone');
  const unplanned = new InvoiceApproveStore(new Api(async (_path, init) => init?.method === 'POST'
    ? new Response(JSON.stringify({ error: { code: 'not_found', message: 'm', requestId: 'r' } }), { status: 404, headers: { 'content-type': 'application/json' } })
    : new Response(JSON.stringify(saved), { headers: { 'content-type': 'application/json' } })), 'd', () => '');
  await unplanned.load();
  assert.equal(unplanned.draft().kind, 'gone');
});

test('a refused approval is said in the words of an invoice', async () => {
  const details = [{ code: 'buyer_contact', column: 'customer' }, { code: 'tax-reason', row: 2, column: 'taxCode' }, { code: 'not-built', column: 'currency' }];
  const { store } = approving(() => [400, { error: { code: 'refused', message: 'refused', requestId: 'r', details } }]);
  await store.load();
  assert.equal(await store.approve(), undefined);
  assert.deepEqual(store.refusal()?.said, [
    'A tax invoice this large shows the customer\u2019s address or email. Give one below.',
    'Line 2 is zero-rated and does not say why. Choose the reason on the line.',
    'Only invoices in EUR, USD and the currency of your books can be approved.',
  ]);
  assert.equal(store.sending(), false);
  assert.deepEqual([mayApproveInvoices(['sales.drafts.approve']), mayApproveInvoices(['purchases.drafts.approve'])], [true, false]);
});

test('a code that needs a reason is told apart at the line', () => {
  const codes = [
    { code: 'standard_sale', label: 'GST on income', direction: 'sale' as const, supplyInfo: false, reasons: [] },
    { code: 'zero_sale', label: 'Zero-rated', direction: 'sale' as const, supplyInfo: false, reasons: [{ code: 'export', label: 'Exported' }] },
  ];
  assert.deepEqual(['', 'standard_sale', 'zero_sale'].map((code) => needsReason(codes, code)), [false, false, true]);
});

test('the reason for zero rating is sent with its line and dropped when the code changes', () => {
  const zero = changedLine(changedLine(line, { taxCode: 'zero_sale' }), { taxReason: 'exported_goods' });
  const sent = invoiceFields({ ...typed, lines: [zero] }, 'NZD', 2, true, '') as InvoiceDraftFields;
  assert.equal(sent.lines[0]!.taxReason, 'exported_goods');
  assert.equal(changedLine(zero, { amount: '2.00' }).taxReason, 'exported_goods');
  const other = changedLine(zero, { taxCode: 'standard_sale' });
  assert.equal(other.taxReason, '');
  assert.ok(!('taxReason' in (invoiceFields({ ...typed, lines: [other] }, 'NZD', 2, true, '') as InvoiceDraftFields).lines[0]!));
  assert.equal(textOf({ ...saved, supplier: null, number: null, lines: [...sent.lines] }, 'NZD', 2).lines[0]!.taxReason, 'exported_goods');
});

test('a new line starts with the sales account, and a line with only that is not sent', async () => {
  const sales = { ...offered, accounts: [{ code: '4100', role: null }, { code: '4000', role: 'sales' }] };
  const sent: Sent[] = [];
  const api = new Api(async (path, init) => {
    if (init?.method === 'POST') sent.push({ path: String(path), body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(String(path).includes('choices') ? sales : String(path).includes('invoice-settings') ? settings : saved), { headers: { 'content-type': 'application/json' } });
  });
  const store = new InvoiceFormStore(api);
  await store.load(books);
  const second = store.addLine();
  assert.deepEqual(store.text().lines.map((each) => each.account), ['4000', '4000']);
  assert.equal(store.changed(), true);
  store.line(second, { account: '4100' });
  store.line(1, { amount: '115' });
  store.addLine();
  await store.save();
  const lines = sent[0]!.body['lines'] as { account: string | null; amount: string | null }[];
  assert.deepEqual(lines.map((each) => [each.account, each.amount]), [['4000', '11500'], ['4100', null]]);
});

test('an invoice nobody has written on is unchanged, though its line has an account', async () => {
  const sales = { ...offered, accounts: [{ code: '4000', role: 'sales' }] };
  const sent: unknown[] = [];
  const store = new InvoiceFormStore(new Api(async (path, init) => {
    if (init?.method === 'POST') sent.push(JSON.parse(String(init.body)).lines);
    return new Response(JSON.stringify(String(path).includes('invoice-settings') ? settings : sales), { headers: { 'content-type': 'application/json' } });
  }));
  await store.load(books);
  assert.equal(store.changed(), false);
  assert.equal(store.text().lines[0]!.account, '4000');
  assert.equal(await store.save(), null);
  assert.deepEqual(sent, []);
  store.change({ note: 'Thank you' });
  await store.save();
  assert.deepEqual(sent, [[]]);
});

test('whoever may not read the settings still gets the form, with the due date left to them', async () => {
  const store = new InvoiceFormStore(new Api(async (path) => {
    const refused = String(path).includes('invoice-settings');
    return new Response(JSON.stringify(refused ? { error: { code: 'forbidden', requestId: 'r' } } : offered), { status: refused ? 403 : 200, headers: { 'content-type': 'application/json' } });
  }));
  await store.load(books);
  assert.deepEqual([store.text().date, store.text().dueDate], ['2026-12-28', '']);
  await store.date('2026-12-30');
  assert.equal(store.text().dueDate, '');
  store.change({ dueDate: '2027-01-15' });
  await store.date('2026-12-31');
  assert.equal(store.text().dueDate, '2027-01-15');
});

test('any other failure to read the settings offers to try again instead of leaving the date empty', async () => {
  const store = new InvoiceFormStore(new Api(async (path) => {
    const failing = String(path).includes('invoice-settings');
    return new Response(JSON.stringify(failing ? { error: { code: 'internal', requestId: 'r' } } : offered), { status: failing ? 500 : 200, headers: { 'content-type': 'application/json' } });
  }));
  await store.load(books);
  assert.equal(store.opened().kind, 'failed');
});

test('a sale in another currency is sent with the day money first came, and one in your own is not', () => {
  const early = { ...typed, moneyFrom: '2026-12-01' };
  const sent = (text: InvoiceText) => {
    const fields = invoiceFields(text, 'NZD', 2, true, '') as InvoiceDraftFields;
    return [fields.currency, fields.moneyFrom];
  };
  assert.deepEqual([sent({ ...early, currency: 'USD' }), sent(early), sent({ ...typed, currency: 'USD' })], [['USD', '2026-12-01'], ['NZD', undefined], ['USD', undefined]]);
});

test('money received on or after the invoice date stops the save for a sale in another currency', () => {
  const sent = (moneyFrom: string, currency: string) => invoiceFields({ ...typed, date: '2026-12-20', dueDate: '', currency, moneyFrom }, 'NZD', 2, true, '');
  const refused = '\u201cMoney received before this date\u201d must be a day before the invoice date.';
  assert.deepEqual([sent('2026-12-20', 'USD'), sent('2026-12-21', 'USD')], [refused, refused]);
  assert.equal(typeof sent('2026-12-21', 'NZD'), 'object');
});

test('another currency clears the GST typed on each line', async () => {
  const store = await opened(server(() => [200, saved], () => saved).api);
  store.line(store.text().lines[0]!.key, { tax: '15.00' });
  store.change({ currency: 'NZD' });
  assert.equal(store.text().lines[0]!.tax, '15.00');
  store.change({ currency: 'USD' });
  assert.equal(store.text().lines[0]!.tax, null);
});

test('a refusal about money received early is said, and a missing rate is named for that day', async () => {
  const foreign = { ...saved, currency: 'USD', date: '2026-12-20', moneyFrom: '2026-12-01' };
  const store = new InvoiceApproveStore(new Api(async (_path, init) => init?.method === 'POST'
    ? new Response(JSON.stringify({ error: { code: 'refused', message: 'm', requestId: 'r', details: [{ code: 'money_from', column: 'moneyFrom' }, { code: 'no_rate', column: 'currency', value: 'USD' }] } }), { status: 400, headers: { 'content-type': 'application/json' } })
    : new Response(JSON.stringify(foreign), { headers: { 'content-type': 'application/json' } })), 'd', (day) => String(day));
  await store.load();
  const preview = store.preview();
  const said = preview.kind === 'refused' ? preview.said.join(' ') : '';
  assert.match(said, /must be a day before the invoice date and after the opening date/);
  assert.match(said, /2026-12-01/);
});

test('a draft in US dollars opens with its currency and the day money came', async () => {
  const store = await opened(server(() => [200, saved], () => ({ ...saved, currency: 'USD', moneyFrom: '2026-12-01' })).api);
  assert.deepEqual([store.opened().kind, store.text().currency, store.text().moneyFrom, store.text().lines[0]!.amount], ['ready', 'USD', '2026-12-01', '115.00']);
});

test('a due date more than 93 days after the invoice date is pointed out', () => {
  assert.deepEqual(['2027-03-23', '2027-03-24', ''].map((due) => paidLate('2026-12-20', due)), [false, true, false]);
});

test('the approve screen of an invoice in another currency says what is owed and what the books count', () => {
  const usd = (amount: string) => ({ amount, currency: 'USD' });
  const nzd = (amount: string) => ({ amount, currency: 'NZD' });
  const plan = { total: usd('115000') };
  assert.equal(owedInBooks({ ...plan, inBooks: { total: nzd('184000'), tax: nzd('24000') } }, 2), 'Your customer owes USD 1,150.00. The books count it as NZD 1,840.00, of which GST 240.00.');
  assert.equal(owedInBooks({ ...plan, inBooks: { total: nzd('184000'), tax: nzd('0') } }, 2), 'Your customer owes USD 1,150.00. The books count it as NZD 1,840.00.');
  assert.equal(owedInBooks(plan, 2), '');
});

test('a plan keeps the figure for the books, and is refused when that is not money', async () => {
  const usd = { amount: '115000', currency: 'USD' };
  const books = { total: { amount: '184000', currency: 'NZD' }, tax: { amount: '24000', currency: 'NZD' } };
  const answer = (inBooks: object) => {
    const plan = { number: 'INV-0001', date: '2026-12-01', dueDate: '2026-12-15', total: usd, rate: null, contact: { id: null, name: 'Harbour Cafe', email: '', addressLines: [] }, entry: [], tax: [], warnings: [], inBooks };
    return planInvoiceDraft({ post: async () => plan } as unknown as Api, 'd1', 1);
  };
  assert.deepEqual((await answer(books)).inBooks, books);
  await assert.rejects(answer({ ...books, total: { amount: 184000, currency: 'NZD' } }));
  await assert.rejects(answer({ total: books.total }));
});
