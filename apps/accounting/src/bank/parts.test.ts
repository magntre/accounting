import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newZealand } from '../countries/nz/index.ts';
import { toHome } from '../fx/rate.ts';
import type { Dated } from '../tax/settings.ts';
import type { OpenDocument } from './allocation.ts';
import { judgeCoding, readParts, type Account, type Given, type Part } from './parts.ts';

const account = (code: string, role: string | null = null, bank = false): Account => ({ id: `id-${code}`, code, role, bank });
const accounts = [account('100', null, true), account('200'), account('400'), account('820', 'tax'), account('610', 'receivable')];
const settings: Dated = {
  startsOn: '2024-04-01',
  registered: true,
  basis: 'payments',
  filingMonths: 6,
  cycleEndMonth: 3,
  balanceMonth: 3,
  rounding: 'per_line',
};

function judged(amount: bigint, parts: Part[], more: Partial<Given> = {}) {
  const line = { date: '2025-05-01', amount, currency: 'NZD', bank: 'id-100' };
  return judgeCoding(parts, { line, accounts, country: newZealand, settings, invoicesOpen: false, ...more });
}

const entry = (amount: bigint, parts: Part[], more?: Partial<Given>) => {
  const result = judged(amount, parts, more);
  assert.ok('lines' in result, JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  return result.lines.map(({ account, side, amount }) => `${side} ${account.slice(3)} ${amount}`);
};

const codes = (amount: bigint, parts: Part[], more?: Partial<Given>) => {
  const result = judged(amount, parts, more);
  return 'refused' in result ? result.refused.map(({ code }) => code) : [];
};

const sale = { account: '200', amount: '115.00', tax: 'standard_sale' };
const purchase = { account: '400', amount: '-115.00', tax: 'standard_purchase', supplyInfo: 'held' };

test('a sale credits income and tax, a purchase debits expense and tax', () => {
  assert.deepEqual(entry(11500n, [sale]), ['debit 100 11500', 'credit 200 10000', 'credit 820 1500']);
  assert.deepEqual(entry(-11500n, [purchase]), ['credit 100 11500', 'debit 400 10000', 'debit 820 1500']);
});

test('a purchase is positive in its tax row, as a sale is, and a refund negative', () => {
  const amounts = (amount: bigint, part: Part) => {
    const result = judged(amount, [part]);
    return 'rows' in result && result.rows.map(({ net, tax, gross }) => [net, tax, gross]);
  };
  assert.deepEqual(amounts(11500n, sale), [[10000n, 1500n, 11500n]]);
  assert.deepEqual(amounts(-11500n, purchase), [[10000n, 1500n, 11500n]]);
  assert.deepEqual(amounts(11500n, { ...purchase, amount: '115.00' }), [[-10000n, -1500n, -11500n]]);
});

test('a payout is split into a clearing amount and a fee of the other sign', () => {
  const parts = [
    { account: '200', amount: '345.00', tax: 'outside' },
    { account: '400', amount: '-10.00', tax: 'exempt' },
  ];
  assert.deepEqual(entry(33500n, parts), ['debit 100 33500', 'credit 200 34500', 'debit 400 1000']);
});

test('a warning for tax without supply information and a hint for a sale', () => {
  const result = judged(-11500n, [{ ...purchase, supplyInfo: 'not_held' }]);
  assert.ok('rows' in result);
  assert.equal(result.rows[0].supplyInfo, 'not_held');
  assert.equal(result.warnings[0], 'The GST is not claimed until you have the tax invoice.');
  assert.deepEqual(result.hints, []);
});

test('a sale is warned against only where the money could pay an invoice or be a payout', () => {
  const hints = (more?: Partial<Given>) => {
    const sold = judged(11500n, [sale], more);
    return 'hints' in sold ? sold.hints : [];
  };
  assert.deepEqual(hints(), []);
  assert.match(hints({ invoicesOpen: true })[0]!, /invoice it pays/);
  assert.match(hints({ accounts: [...accounts, account('620', 'gateway_clearing')] })[0]!, /clearing account/);
});

test('money coming back on a purchase that was never claimed is warned about in its own words', () => {
  const result = judged(11500n, [{ ...purchase, amount: '115.00', supplyInfo: 'not_held' }]);
  assert.ok('warnings' in result);
  assert.deepEqual(result.warnings, ['This GST was not claimed, so it goes in no box of a GST return.']);
});

test('a warning names its part only when the line is split', () => {
  const unheld = { ...purchase, supplyInfo: 'not_held' };
  const result = judged(-23000n, [unheld, unheld]);
  assert.ok('warnings' in result);
  assert.deepEqual(result.warnings, ['part 1: the GST is not claimed until you have the tax invoice.', 'part 2: the GST is not claimed until you have the tax invoice.']);
});

test('a purchase whose tax rounds to nothing may say whether supply information is held, and records nothing', () => {
  for (const supplyInfo of ['held', 'not_held', undefined]) {
    const result = judged(-3n, [{ ...purchase, amount: '-0.03', supplyInfo }]);
    assert.ok('rows' in result);
    assert.deepEqual([result.rows[0].tax, result.rows[0].supplyInfo, result.warnings], [0n, null, []]);
  }
  assert.deepEqual(codes(-3n, [{ ...purchase, amount: '-0.03', supplyInfo: 'maybe' }]), ['supply_info']);
  assert.deepEqual(codes(-3n, [{ ...purchase, amount: '-0.03', tax: 'zero_purchase' }]), ['supply_info']);
});

test('the sales account is coded as any income account', () => {
  const chart = [...accounts, account('210', 'sales')];
  const coded = entry(11500n, [{ ...sale, account: '210' }], { accounts: chart });
  assert.deepEqual(coded, ['debit 100 11500', 'credit 210 10000', 'credit 820 1500']);
  assert.deepEqual(codes(11500n, [{ ...sale, account: '610' }], { accounts: chart }), ['account']);
  const unregistered = { accounts: chart, settings: undefined };
  assert.deepEqual(entry(11500n, [{ account: '210', amount: '115.00' }], unregistered), ['debit 100 11500', 'credit 210 11500']);
});

test('each thing that is refused', () => {
  const cases: [bigint, Part[], string, Partial<Given>?][] = [
    [11500n, [{ ...sale, account: '999' }], 'unknown_account'],
    [11500n, [{ ...sale, account: '100' }], 'account'],
    [11500n, [{ ...sale, account: '610' }], 'account'],
    [11500n, [{ ...sale, account: '820' }], 'account'],
    [11500n, [{ ...sale, amount: '0.00' }], 'bad_amount'],
    [11500n, [{ ...sale, amount: '115.001' }], 'bad_amount'],
    [11500n, [{ ...sale, amount: '1,15' }], 'bad_amount'],
    [11500n, [{ ...sale, amount: '99999999999999999999.00' }], 'bad_amount'],
    [11500n, [{ account: '200', amount: '115.00' }], 'tax_code'],
    [11500n, [{ ...sale, tax: 'reverse_charge' }], 'not-built'],
    [11500n, [{ ...sale, supplyInfo: 'held' }], 'supply_info'],
    [-11500n, [{ ...purchase, supplyInfo: undefined }], 'supply_info'],
    [11400n, [sale], 'sum'],
    [0n, [sale, { ...sale, amount: '-115.00' }], 'no_amount'],
    [-11500n, [{ ...purchase, tax: 'exempt' }], 'supply_info'],
    [11500n, [sale], 'no_tax_account', { accounts: accounts.filter(({ role }) => role !== 'tax') }],
    [11500n, [sale], 'not-registered', { settings: undefined }],
  ];
  for (const [amount, parts, code, more] of cases) assert.deepEqual(codes(amount, parts, more), [code]);
});

test('the sale parts of a line are limited together, so a split passes no limit', () => {
  const half = { ...sale, amount: '115000.00' };
  assert.deepEqual(codes(23000000n, [half, half]), ['not-built', 'not-built']);
  assert.deepEqual(codes(11500000n, [half]), []);
});

test('without registration a part has no code and no tax row', () => {
  const result = judged(11500n, [{ account: '200', amount: '115.00' }], { settings: undefined });
  assert.ok('rows' in result);
  assert.deepEqual([result.rows.length, result.lines.length], [0, 2]);
});

test('a clearing account takes a payout with the code outside, never as a sale', () => {
  const clearing = [...accounts, account('630', 'gateway_clearing')];
  const payout = { account: '630', amount: '115.00', tax: 'outside' };
  assert.deepEqual(entry(11500n, [payout], { accounts: clearing }), ['debit 100 11500', 'credit 630 11500']);
  assert.deepEqual(codes(11500n, [{ ...payout, tax: 'standard_sale' }], { accounts: clearing }), ['account']);
});

test('the tax account takes a payment to the tax office with the code outside', () => {
  assert.deepEqual(entry(-5000n, [{ account: '820', amount: '-50.00', tax: 'outside' }]), ['credit 100 5000', 'debit 820 5000']);
});

test('the parts file is a short array of known text fields', () => {
  const read = (text: string) => readParts(new TextEncoder().encode(text));
  assert.deepEqual(read(JSON.stringify([sale])), [sale]);
  for (const text of ['', '{}', '[]', '[null]', '[{"account":"200","amount":1}]', '[{"account":"2","amount":"1","tax":1}]', '[{"account":"2","amount":"1","x":"y"}]']) {
    assert.ok('refused' in read(text), text);
  }
  assert.ok('refused' in readParts(new Uint8Array([91, 34, 255, 34, 93])));
  assert.ok('refused' in read(JSON.stringify(Array(51).fill(sale))));
  assert.ok(Array.isArray(read(JSON.stringify(Array(50).fill(sale)))));
  assert.ok('refused' in read(JSON.stringify([{ ...sale, reason: 'x'.repeat(32 * 1024) }])));
});

const dollars = (amount: bigint, rate: bigint, carried: bigint) => ({
  line: { date: '2025-05-01', amount, currency: 'USD', bank: 'id-100' },
  foreign: {
    currency: 'NZD',
    toHome: (minor: bigint) => {
      const quoted = `${rate / 10n}.${rate % 10n}`;
      const at = { currency: 'USD', date: '2025-05-01', quoted, quote: 'home_per_foreign' as const };
      return toHome({ minor, currency: 'USD' }, at, 'NZD')?.minor;
    },
    carried: amount < 0n ? carried : undefined,
    clearing: 'id-830',
    result: 'id-840',
  },
});

const inCurrencies = (amount: bigint, parts: Part[], more: Partial<Given>) => {
  const result = judged(amount, parts, more);
  assert.ok('lines' in result, String('refused' in result && result.refused[0].message));
  return result.lines.map(({ account, side, amount, currency }) => `${side} ${account.slice(3)} ${amount} ${currency}`);
};

test('foreign money is paired with clearing, its parts booked at home value and the tax kept in both', () => {
  const more = dollars(11500n, 16n, 18400n);
  assert.deepEqual(inCurrencies(11500n, [sale], more), [
    'debit 100 11500 USD',
    'credit 830 11500 USD',
    'debit 830 18400 NZD',
    'credit 200 16000 NZD',
    'credit 820 2400 NZD',
  ]);
  const result = judged(11500n, [sale], more);
  assert.ok('rows' in result);
  const { net, tax, gross, home } = result.rows[0];
  assert.deepEqual([net, tax, gross, home], [10000n, 1500n, 11500n, { net: 16000n, tax: 2400n, gross: 18400n }]);
});

test('money paid out gives up what it was carried at, and the difference is a gain or a loss', () => {
  const spend = { ...purchase, amount: '-23.00' };
  const gain = dollars(-2300n, 17n, -3680n);
  assert.deepEqual(inCurrencies(-2300n, [spend], gain), [
    'credit 100 2300 USD',
    'debit 830 2300 USD',
    'credit 830 3680 NZD',
    'debit 400 3400 NZD',
    'debit 820 510 NZD',
    'credit 840 230 NZD',
  ]);
  assert.equal(inCurrencies(-2300n, [spend], dollars(-2300n, 17n, -4000n)).at(-1), 'debit 840 90 NZD');
  const rows = judged(-2300n, [spend], gain);
  assert.ok('rows' in rows);
  assert.deepEqual([rows.rows[0].net, rows.rows[0].tax, rows.rows[0].gross], [2000n, 300n, 2300n]);
  assert.deepEqual(rows.rows[0].home, { net: 3400n, tax: 510n, gross: 3910n });
});

test('a foreign line puts nothing into a gateway account yet, and a difference needs its account', () => {
  const more = dollars(-2300n, 17n, -3680n);
  const gateway = { ...more, accounts: [...accounts, account('620', 'gateway_clearing')] };
  assert.deepEqual(codes(-2300n, [{ account: '620', amount: '-23.00', tax: 'outside' }], gateway), ['not-built']);
  const lacking = { ...more, foreign: { ...more.foreign, result: undefined } };
  assert.deepEqual(codes(-2300n, [{ ...purchase, amount: '-23.00' }], lacking), ['no_role']);
});

test('money put into a gateway account keeps what the bank gave up, and only a repaid shortfall makes a difference', () => {
  const gateway = account('620', 'gateway_clearing');
  const into = { account: '620', amount: '-23.00', tax: 'outside' };
  const putting = (value: bigint) => {
    const more = dollars(-2300n, 17n, -3680n);
    const drawn = { account: gateway.id, currency: 'USD', amount: -2300n, value };
    return { ...more, accounts: [...accounts, gateway], foreign: { ...more.foreign, drawn } };
  };
  assert.deepEqual(inCurrencies(-2300n, [into], putting(-3680n)), ['credit 100 2300 USD', 'debit 620 2300 USD']);
  assert.deepEqual(inCurrencies(-2300n, [into], putting(-3450n)), [
    'credit 100 2300 USD',
    'debit 620 2300 USD',
    'credit 830 230 NZD',
    'debit 840 230 NZD',
  ]);
});

test('money from a gateway account keeps its carried value, and a fee kept from it is at the rate of the day', () => {
  const gateway = account('620', 'gateway_clearing');
  const fee = { account: '400', amount: '-2.50', tax: 'exempt' };
  const fromGateway = { account: '620', amount: '115.00', tax: 'outside' };
  const holding = (amount: bigint, value = 23000n) => {
    const more = dollars(amount, 16n, 0n);
    const drawn = { account: gateway.id, currency: 'USD', amount: 11500n, value };
    return { ...more, accounts: [...accounts, gateway], foreign: { ...more.foreign, drawn } };
  };
  assert.deepEqual(inCurrencies(11500n, [fromGateway], holding(11500n)), ['debit 100 11500 USD', 'credit 620 11500 USD']);
  assert.deepEqual(inCurrencies(11250n, [fromGateway, fee], holding(11250n)), [
    'debit 100 11250 USD',
    'credit 620 11500 USD',
    'debit 830 250 USD',
    'credit 830 500 NZD',
    'debit 400 400 NZD',
    'debit 840 100 NZD',
  ]);
  const uneven = inCurrencies(11250n, [fromGateway, fee], holding(11250n, 23001n));
  assert.deepEqual(uneven.slice(3), ['credit 830 500 NZD', 'debit 400 400 NZD', 'debit 840 100 NZD']);
  const interest = { account: '200', amount: '1.00', tax: 'outside' };
  assert.deepEqual(inCurrencies(11600n, [fromGateway, interest], holding(11600n)), [
    'debit 100 11600 USD',
    'credit 620 11500 USD',
    'credit 830 100 USD',
    'debit 830 160 NZD',
    'credit 200 160 NZD',
  ]);
  assert.deepEqual(codes(23000n, [fromGateway, fromGateway], holding(23000n)), ['not-built']);
  const back = { ...fromGateway, amount: '-15.00' };
  assert.deepEqual(codes(10000n, [back, fromGateway], holding(10000n)), ['not-built']);
});

test('what a payout takes beyond what the gateway holds is valued at the payout rate, with a warning', () => {
  const gateway = account('620', 'gateway_clearing');
  const part = { account: '620', amount: '1571.40', currency: 'USD', taken: '1000.00', fee: '30.00', feeAccount: '400', tax: 'exempt' };
  const short = (value: bigint, short: bigint, now = { foreign: 0n, home: 0n }) => ({
    accounts: [...accounts, gateway],
    payouts: { clearing: 'id-830', result: 'id-840', released: new Map([[0, { value, short, now }]]) },
  });
  assert.deepEqual(inCurrencies(157140n, [part], short(0n, 100000n)).slice(3), ['credit 830 162000 undefined', 'debit 400 4860 undefined']);
  assert.deepEqual(inCurrencies(157140n, [part], short(100000n, 40000n)).slice(3), [
    'credit 830 164800 undefined',
    'debit 840 2800 undefined',
    'debit 400 4860 undefined',
  ]);
  const coded = judged(157140n, [part], short(0n, 1n));
  assert.ok(!('refused' in coded) && coded.warnings.some((warning) => warning.includes('goes below zero')));
  assert.ok(!('refused' in coded) && coded.warnings.some((warning) => warning.endsWith('already recorded on its invoice is not entered here again.')));
  const late = short(0n, 100000n, { foreign: 200000n, home: 150000n });
  assert.deepEqual(inCurrencies(157140n, [part], late).slice(3), ['credit 830 75000 undefined', 'credit 840 87000 undefined', 'debit 400 4860 undefined']);
  const kept = judged(157140n, [part], late);
  assert.ok(!('refused' in kept) && !kept.warnings.some((warning) => warning.includes('goes below zero')));
});

test('a payout into the home account releases what the gateway carried, with its fee and the difference', () => {
  const gateway = account('620', 'gateway_clearing');
  const from = (currency: string, amount: string, taken: string, fee: string) => {
    return { account: '620', amount, currency, taken, fee, feeAccount: '400', tax: 'exempt' };
  };
  const given = (released: [number, bigint][]) => ({
    accounts: [...accounts, gateway, account('210', 'sales')],
    payouts: { clearing: 'id-830', result: 'id-840', released: new Map(released.map(([index, value]) => [index, { value, short: 0n, now: { foreign: 10n ** 12n, home: 10n ** 12n } }])) },
  });
  const dollarsPaid = from('USD', '1571.40', '1000.00', '30.00');
  assert.deepEqual(inCurrencies(157140n, [dollarsPaid], given([[0, 164022n]])), [
    'debit 100 157140 undefined',
    'credit 620 100000 USD',
    'debit 830 100000 USD',
    'credit 830 164022 undefined',
    'debit 840 2022 undefined',
    'debit 400 4860 undefined',
  ]);
  const euros = from('EUR', '690.64', '400.00', '12.00');
  const both = inCurrencies(226204n, [dollarsPaid, euros], given([[0, 164022n], [1, 72000n]]));
  assert.deepEqual(both.slice(-3), ['credit 830 72000 undefined', 'debit 840 800 undefined', 'debit 400 2136 undefined']);
  const twice = [dollarsPaid, dollarsPaid];
  assert.deepEqual(codes(314280n, twice, given([[0, 164022n]])), ['twice']);
  assert.deepEqual(codes(157140n, [{ ...dollarsPaid, fee: '1000.00' }], given([[0, 164022n]])), ['bad_amount']);
  assert.deepEqual(codes(157140n, [{ ...dollarsPaid, currency: 'CHF' }], given([])), ['bad_currency']);
  const released = given([[0, 164022n]]);
  for (const wrong of [{ fee: '-1.00' }, { taken: '-1000.00' }, { taken: '0.00' }]) {
    assert.deepEqual(codes(157140n, [{ ...dollarsPaid, ...wrong }], released), ['bad_amount']);
  }
  const noResult = { ...released, payouts: { ...released.payouts, result: undefined } };
  assert.deepEqual(codes(157140n, [dollarsPaid], noResult), ['no_role']);
  assert.deepEqual(codes(157140n, [{ ...dollarsPaid, feeAccount: undefined }], released), ['unknown_account']);
  assert.deepEqual(codes(157140n, [{ ...dollarsPaid, fee: '0.00' }], released), ['bad_parts']);
  const tiny = { ...dollarsPaid, amount: '0.40', taken: '1.00', fee: '0.01' };
  assert.deepEqual(inCurrencies(40n, [tiny], given([[0, 40n]])), [
    'debit 100 40 undefined',
    'credit 620 100 USD',
    'debit 830 100 USD',
    'credit 830 40 undefined',
  ]);
  assert.deepEqual(inCurrencies(157140n, [dollarsPaid], given([[0, 160000n]])).at(-2), 'credit 840 2000 undefined');
  const half = { ...dollarsPaid, amount: '1.00', taken: '0.03', fee: '0.01' };
  assert.deepEqual(inCurrencies(101n, [{ ...half, amount: '1.01' }], given([[0, 152n]])).at(-1), 'debit 400 50 undefined');
  for (const wrong of [{ account: '200' }, { account: '999' }, { feeAccount: '820' }, { feeAccount: '210' }]) {
    assert.deepEqual(codes(157140n, [{ ...dollarsPaid, ...wrong }], released), ['account']);
  }
  for (const taken of ['abc', '10.005', '']) {
    assert.deepEqual(codes(157140n, [{ ...dollarsPaid, taken }], released), ['bad_amount']);
    assert.deepEqual(codes(157140n, [{ ...dollarsPaid, fee: taken }], released), ['bad_amount']);
  }
  const huge = { ...dollarsPaid, amount: '1000000000000.00', taken: '1.00', fee: '0.99' };
  assert.deepEqual(codes(100000000000000n, [huge], given([[0, 100n]])), ['bad_amount']);
  for (const amount of ['0.00', '-1.00']) {
    assert.deepEqual(codes(157140n, [{ ...dollarsPaid, amount }, { account: '200', amount: '1571.40', tax: 'exempt' }], released), ['bad_amount']);
  }
  const { fee, feeAccount, tax, ...free } = dollarsPaid;
  assert.deepEqual(inCurrencies(157140n, [free], released).slice(-2), ['credit 830 164022 undefined', 'debit 840 6882 undefined']);
  assert.deepEqual(codes(157140n, [{ ...dollarsPaid, tax: undefined }], released), ['tax_code']);
  const onForeignLine = { foreign: { currency: 'NZD', clearing: 'id-830', toHome: (minor: bigint) => minor } };
  assert.deepEqual(codes(157140n, [dollarsPaid], onForeignLine), ['not-built']);
  assert.deepEqual(codes(157140n, [{ ...dollarsPaid, tax: 'standard_sale' }], released), ['tax_code']);
  const taxed = { ...dollarsPaid, tax: 'standard_purchase', supplyInfo: 'held' };
  assert.deepEqual(inCurrencies(157140n, [taxed], released).slice(-2), ['debit 400 4226 undefined', 'debit 820 634 undefined']);
});

test('the parts of a line add up to its converted value, so only money paid out makes a gain or loss', () => {
  const cents = (amount: string) => ({ account: '200', amount, tax: 'outside' });
  const received = inCurrencies(3n, [cents('0.01'), cents('0.01'), cents('0.01')], dollars(3n, 16n, 0n));
  assert.deepEqual(received.slice(2), ['debit 830 5 NZD', 'credit 200 2 NZD', 'credit 200 1 NZD', 'credit 200 2 NZD']);
  const spent = [cents('-0.01'), cents('-0.01'), cents('-0.01')];
  assert.equal(inCurrencies(-3n, spent, dollars(-3n, 16n, -5n)).filter((line) => line.includes(' 840 ')).length, 0);
  assert.equal(inCurrencies(-3n, spent, dollars(-3n, 16n, -6n)).at(-1), 'debit 840 1 NZD');
});

test('a part whose home value is too large is refused, also inside a small line', () => {
  const parts = [
    { account: '200', amount: '9000000000000.00', tax: 'outside' },
    { account: '400', amount: '-8999999999999.99', tax: 'exempt' },
  ];
  assert.deepEqual(codes(1n, parts, dollars(1n, 16n, 0n)), ['too_large', 'too_large']);
});

const usdBill: OpenDocument = {
  dueSinceIssue: false,
  supplied: '2025-04-01',
  id: 'one',
  kind: 'bill',
  number: 'S-1',
  currency: 'USD',
  paid: 0n,
  released: 0n,
  lines: [{ taxRow: null, gross: 10000n, tax: 0n, dueGross: 0n, dueTax: 0n, supplyInfo: null, home: { gross: 16000n, tax: 0n, dueGross: 0n, dueTax: 0n } }],
};
const abroad = [account('630', 'payable'), account('830', 'fx_clearing'), account('840', 'fx_result')];
const paying = { accounts: [...accounts, ...abroad], documents: [usdBill] };
const inEach = (amount: bigint, parts: Part[], more: Partial<Given>) => {
  const result = judged(amount, parts, more);
  assert.ok('lines' in result, JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  return result.lines.map(({ account, side, amount, currency = 'NZD' }) => `${side} ${account.slice(3)} ${amount} ${currency}`);
};

test('a bill in USD paid from an NZD account releases its home value and books the difference', () => {
  const lacking = { ...paying, accounts: paying.accounts.filter((each) => each.role !== 'fx_result') };
  assert.deepEqual(codes(-16500n, [{ document: 'one', amount: '-165.00', settles: '-100.00' }], lacking), ['no_role']);
  assert.deepEqual(inEach(-16500n, [{ document: 'one', amount: '-165.00', settles: '-100.00' }], paying), [
    'credit 100 16500 NZD',
    'debit 830 16000 NZD',
    'debit 840 500 NZD',
    'debit 630 10000 USD',
    'credit 830 10000 USD',
  ]);
  assert.deepEqual(inEach(-4700n, [{ document: 'one', amount: '-47.00', settles: '-30.00' }], paying), [
    'credit 100 4700 NZD',
    'debit 830 4800 NZD',
    'credit 840 100 NZD',
    'debit 630 3000 USD',
    'credit 830 3000 USD',
  ]);
});

test('a bill in USD paid from a USD account releases what the account carried it at, against the value of the bill', () => {
  const more = dollars(-10000n, 17n, -15500n);
  const given = { ...more, accounts: [...accounts, ...abroad], documents: [usdBill] };
  assert.deepEqual(inEach(-10000n, [{ document: 'one', amount: '-100.00' }], given), [
    'credit 100 10000 USD',
    'credit 830 15500 NZD',
    'debit 830 16000 NZD',
    'credit 840 500 NZD',
    'debit 630 10000 USD',
  ]);
  const result = judged(-10000n, [{ document: 'one', amount: '-100.00' }], given);
  assert.ok('paid' in result);
  assert.deepEqual(result.paid.map(({ currency, taxCurrency }) => [currency, taxCurrency]), [['USD', 'NZD']]);
});

test('a payment of a document in another currency says what it settles, with the sign of the amount', () => {
  const part = { document: 'one', amount: '-165.00' };
  assert.deepEqual(codes(-16500n, [part], paying), ['bad_amount']);
  assert.deepEqual(codes(-16500n, [{ document: 'two', amount: 'much' }], paying), ['bad_amount', 'unknown_document']);
  assert.deepEqual(codes(-16500n, [{ ...part, settles: '100.00' }], paying), ['bad_amount']);
  assert.deepEqual(codes(-16500n, [{ ...part, settles: '-100.01' }], paying), ['outstanding']);
  assert.deepEqual(codes(-16500n, [{ ...part, settles: '-100.00' }], { ...paying, accounts: [...accounts, abroad[0]] }), ['no_role']);
  const home = { ...paying, documents: [{ ...usdBill, currency: 'NZD' }] };
  assert.deepEqual(codes(-10000n, [{ document: 'one', amount: '-100.00', settles: '-100.00' }], home), ['bad_parts']);
});

test('paying a document in another currency is refused where it is not built', () => {
  const part = [{ document: 'one', amount: '-100.00' }];
  const euros = { ...usdBill, currency: 'EUR' };
  const more = dollars(-10000n, 17n, -15500n);
  const given = { ...more, accounts: [...accounts, ...abroad] };
  assert.deepEqual(codes(-10000n, part, { ...given, documents: [euros] }), ['not-built']);
  const bare = { ...usdBill, lines: [{ ...usdBill.lines[0], home: undefined }] };
  assert.deepEqual(codes(-10000n, part, { ...given, documents: [bare] }), ['not-built']);
  assert.deepEqual(codes(-10000n, part, { ...given, documents: [{ ...usdBill, currency: 'NZD' }] }), ['not-built']);
});

const pendingTax = [account('810', 'tax_pending')];
const usdInvoice: OpenDocument = { ...usdBill, kind: 'invoice', number: 'A-1' };
const received = { accounts: [...accounts, ...abroad], documents: [usdInvoice] };
const into = (amount: bigint, rate: bigint) => {
  const more = dollars(amount, rate, 0n);
  return { ...more, accounts: received.accounts, documents: [usdInvoice] };
};

test('money dated before its invoice in another currency is not taken for it', () => {
  const part = [{ document: 'one', amount: '165.00', settles: '100.00' }];
  const dated = (supplied: string) => ({ ...received, documents: [{ ...usdInvoice, supplied }] });
  assert.deepEqual(codes(16500n, part, dated('2025-05-02')), ['not-built']);
  assert.deepEqual(inEach(16500n, part, dated('2025-05-01')), inEach(16500n, part, received));
});

test('an invoice in USD received in NZD releases its home value and books the difference', () => {
  assert.deepEqual(inEach(16500n, [{ document: 'one', amount: '165.00', settles: '100.00' }], received), [
    'debit 100 16500 NZD',
    'credit 830 16000 NZD',
    'credit 840 500 NZD',
    'credit 610 10000 USD',
    'debit 830 10000 USD',
  ]);
  assert.deepEqual(inEach(9000n, [{ document: 'one', amount: '90.00', settles: '60.00' }], received), [
    'debit 100 9000 NZD',
    'credit 830 9600 NZD',
    'debit 840 600 NZD',
    'credit 610 6000 USD',
    'debit 830 6000 USD',
  ]);
});

test('an invoice received into a USD account is carried at the rate of the day, and the difference is a gain or loss', () => {
  const part = [{ document: 'one', amount: '100.00' }];
  assert.deepEqual(inEach(10000n, part, into(10000n, 17n)), [
    'debit 100 10000 USD',
    'debit 830 17000 NZD',
    'credit 830 16000 NZD',
    'credit 840 1000 NZD',
    'credit 610 10000 USD',
  ]);
  const result = judged(10000n, part, into(10000n, 15n));
  assert.ok('lines' in result);
  assert.equal(result.carried, 15000n);
  assert.deepEqual(result.paid.map(({ released }) => released), [16000n]);
});

test('a bank fee taken from a receipt in USD leaves the account carrying what arrived at the rate of the day', () => {
  const parts = [{ document: 'one', amount: '100.00' }, { account: '400', amount: '-5.00', tax: 'outside' }];
  const result = judged(9500n, parts, into(9500n, 17n));
  assert.ok('lines' in result, String('refused' in result && result.refused[0].message));
  assert.equal(result.carried, 16150n);
});

test('two invoices received in one amount into a USD account are each revalued', () => {
  const second = { ...usdInvoice, id: 'two', number: 'A-2' };
  const given = { ...into(20000n, 17n), documents: [usdInvoice, second] };
  const parts = [{ document: 'one', amount: '100.00' }, { document: 'two', amount: '100.00' }];
  const result = judged(20000n, parts, given);
  assert.ok('lines' in result, String('refused' in result && result.refused[0].message));
  assert.equal(result.carried, 34000n);
  assert.ok(result.lines.some(({ account, side, amount }) => account === 'id-840' && side === 'credit' && amount === 2000n));
});

test('a receipt whose value at the rate of the day is too large is refused', () => {
  const [line] = usdBill.lines;
  const large = { ...usdInvoice, lines: [{ ...line!, gross: 900000000000000n }] };
  const given = { ...into(900000000000000n, 9999999n), documents: [large] };
  assert.deepEqual(codes(900000000000000n, [{ document: 'one', amount: '9000000000000.00' }], given), ['too_large']);
});

test('a document is not paid on a line that draws more from a gateway account than arrived', () => {
  const gateway = account('620', 'gateway_clearing');
  const more = into(15000n, 17n);
  const drawn = { account: gateway.id, currency: 'USD', amount: 11500n, value: 23000n };
  const smaller = { ...into(10000n, 17n), accounts: [...received.accounts, gateway], foreign: { ...more.foreign, drawn } };
  const parts = [
    { account: '620', amount: '115.00', tax: 'outside' },
    { document: 'one', amount: '100.00' },
    { account: '400', amount: '-115.00', tax: 'exempt' },
  ];
  assert.deepEqual(codes(10000n, parts, smaller), ['not-built']);
});

test('a taxed invoice in USD has its tax fall due in NZD at the invoice rate', () => {
  const [line] = usdBill.lines;
  const taxed = { ...line!, taxRow: 'row', tax: 1500n, home: { gross: 16000n, tax: 2400n, dueGross: 0n, dueTax: 0n } };
  const given = { ...into(10000n, 17n), accounts: [...received.accounts, ...pendingTax], documents: [{ ...usdInvoice, lines: [taxed] }] };
  const result = judged(10000n, [{ document: 'one', amount: '100.00' }], given);
  assert.ok('paid' in result, String('refused' in result && result.refused[0].message));
  assert.deepEqual(result.paid.map(({ tax, taxCurrency }) => [tax, taxCurrency]), [[2400n, 'NZD']]);
  assert.deepEqual(result.lines.filter((each) => each.account === 'id-810' || each.account === 'id-820').map(({ account, side, amount }) => `${side} ${account.slice(3)} ${amount}`), [
    'debit 810 2400',
    'credit 820 2400',
  ]);
});


test('a USD account payment of a taxed bill has its tax fall due in NZD at the bill rate', () => {
  const [line] = usdBill.lines;
  const taxed = { ...line!, taxRow: 'row', tax: 1500n, home: { gross: 16000n, tax: 2400n, dueGross: 0n, dueTax: 0n } };
  const more = dollars(-10000n, 17n, -15500n);
  const given = { ...more, accounts: [...accounts, ...abroad, ...pendingTax], documents: [{ ...usdBill, lines: [taxed] }] };
  const result = judged(-10000n, [{ document: 'one', amount: '-100.00' }], given);
  assert.ok('paid' in result, JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  assert.deepEqual(result.paid.map(({ tax, taxCurrency }) => [tax, taxCurrency]), [[2400n, 'NZD']]);
  assert.deepEqual(inEach(-10000n, [{ document: 'one', amount: '-100.00' }], given), [
    'credit 100 10000 USD',
    'credit 830 15500 NZD',
    'credit 810 2400 NZD',
    'debit 820 2400 NZD',
    'debit 830 16000 NZD',
    'credit 840 500 NZD',
    'debit 630 10000 USD',
  ]);
});

test('a document in NZD has its tax fall due on the gross and tax left on its lines, not on their home values', () => {
  const unreduced = { gross: 11500n, tax: 1500n, dueGross: 0n, dueTax: 0n };
  const lines = [{ taxRow: 'row', gross: 5750n, tax: 750n, dueGross: 0n, dueTax: 0n, supplyInfo: null, home: unreduced }];
  const bill = { ...usdBill, currency: 'NZD', lines };
  const result = judged(-5750n, [{ document: 'one', amount: '-57.50' }], { ...paying, accounts: [...paying.accounts, ...pendingTax], documents: [bill] });
  assert.ok('paid' in result, JSON.stringify(result, (_, value) => (typeof value === 'bigint' ? String(value) : value)));
  assert.deepEqual(result.paid.map(({ tax, released }) => [tax, released]), [[750n, undefined]]);
});

test('refunding a credited invoice in USD from a USD account books the difference from the value owed back', () => {
  const [line] = usdBill.lines;
  const credited = { ...line!, gross: 7500n, home: { gross: 12000n, tax: 0n, dueGross: 16000n, dueTax: 0n }, dueGross: 10000n };
  const owing = { ...usdInvoice, paid: 10000n, released: 16000n, lines: [credited] };
  const given = { ...dollars(-2500n, 17n, -4250n), accounts: received.accounts, documents: [owing] };
  assert.deepEqual(inEach(-2500n, [{ document: 'one', amount: '-25.00' }], given), [
    'credit 100 2500 USD',
    'credit 830 4250 NZD',
    'debit 830 4000 NZD',
    'debit 840 250 NZD',
    'debit 610 2500 USD',
  ]);
});

const exchangeOf = (amount: bigint, parts: Part[], more: Partial<Given>) => {
  const result = judged(amount, parts, more);
  assert.ok('exchange' in result, String('refused' in result && result.refused[0].message));
  const { currency, rows, line } = result.exchange;
  const booked = result.lines
    .filter(({ account }) => account === 'id-840')
    .reduce((sum, { side, amount }) => sum + (side === 'credit' ? amount : -amount), 0n);
  const shown = [...rows.values()].reduce((sum, own) => sum + own, line ?? 0n);
  assert.equal(shown, booked);
  assert.equal(currency, 'NZD');
  return { rows: [...rows], line };
};

const secondBill = { ...usdBill, id: 'two', number: 'S-2' };
const twoBills = { ...paying, documents: [usdBill, secondBill] };
const fromDollars = (amount: bigint, carried: bigint) => ({ ...dollars(amount, 17n, carried), ...twoBills });

test('a payment from an NZD account says the gain or loss of each bill or invoice it pays', () => {
  const pays = (amount: string, settles: string, document = 'one') => ({ document, amount, settles });
  assert.deepEqual(exchangeOf(-16500n, [pays('-165.00', '-100.00')], paying), { rows: [[1, -500n]], line: undefined });
  assert.deepEqual(exchangeOf(-4700n, [pays('-47.00', '-30.00')], paying), { rows: [[1, 100n]], line: undefined });
  assert.deepEqual(exchangeOf(-16000n, [pays('-160.00', '-100.00')], paying), { rows: [[1, 0n]], line: undefined });
  assert.deepEqual(exchangeOf(-22000n, [pays('-165.00', '-100.00'), pays('-55.00', '-33.33', 'two')], twoBills), {
    rows: [[1, -500n], [2, -167n]],
    line: undefined,
  });
  assert.deepEqual(exchangeOf(9000n, [pays('90.00', '60.00')], received), { rows: [[1, -600n]], line: undefined });
  assert.deepEqual(exchangeOf(16500n, [pays('165.00', '100.00')], received), { rows: [[1, 500n]], line: undefined });
});

test('money into a USD account says the gain or loss of each invoice, beside what else the line holds', () => {
  const second = { ...usdInvoice, id: 'two', number: 'A-2' };
  const given = { ...into(6666n, 17n), documents: [usdInvoice, second] };
  const parts = [{ document: 'one', amount: '33.33' }, { document: 'two', amount: '33.33' }];
  assert.deepEqual(exchangeOf(6666n, parts, given), { rows: [[1, 333n], [2, 333n]], line: undefined });
  const fee = [{ document: 'one', amount: '100.00' }, { account: '400', amount: '-5.00', tax: 'outside' }];
  assert.deepEqual(exchangeOf(9500n, fee, into(9500n, 15n)), { rows: [[1, -1000n]], line: undefined });
});

test('one bill alone paid from a USD account carries the difference of the line', () => {
  const part = [{ document: 'one', amount: '-100.00' }];
  assert.deepEqual(exchangeOf(-10000n, part, fromDollars(-10000n, -15500n)), { rows: [[1, 500n]], line: undefined });
  assert.deepEqual(exchangeOf(-10000n, part, fromDollars(-10000n, -16000n)), { rows: [[1, 0n]], line: undefined });
});

test('money out of a USD account with more than one bill alone has one difference for the whole line', () => {
  const bills = [{ document: 'one', amount: '-100.00' }, { document: 'two', amount: '-100.00' }];
  assert.deepEqual(exchangeOf(-20000n, bills, fromDollars(-20000n, -31000n)), { rows: [], line: 1000n });
  const mixed = [{ document: 'one', amount: '-100.00' }, { account: '400', amount: '-5.00', tax: 'outside' }];
  assert.deepEqual(exchangeOf(-10500n, mixed, fromDollars(-10500n, -17000n)), { rows: [], line: -(17000n - 16850n) });
  const spent = [{ account: '400', amount: '-5.00', tax: 'outside' }];
  assert.deepEqual(exchangeOf(-500n, spent, fromDollars(-500n, -800n)), { rows: [], line: 50n });
});

test('money in that draws more from a gateway account than arrived has its difference on the line', () => {
  const gateway = account('620', 'gateway_clearing');
  const more = into(10000n, 17n);
  const drawn = { account: gateway.id, currency: 'USD', amount: 11500n, value: 23000n };
  const given = { ...more, accounts: [...received.accounts, gateway], foreign: { ...more.foreign, drawn } };
  const parts = [{ account: '620', amount: '115.00', tax: 'outside' }, { account: '400', amount: '-15.00', tax: 'outside' }];
  assert.deepEqual(exchangeOf(10000n, parts, given), { rows: [], line: -450n });
});
