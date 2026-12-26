export type Part = { account: string; tax: string } | { document: string };
export type Line = { bank: '100' | '110'; date: string; cents: bigint; details: string; parts: (Part & { cents: bigint })[] };

export const businessName = 'Kowhai Joinery (demo)';
export const userName = 'Demo user (invented data)';

export const chart = `code,name,type
100,Cheque account,asset
110,Tax savings,asset
120,Transfers between own accounts,asset
610,Online card payments on the way,asset
620,Customers who owe us,asset
630,Tools and machinery,asset
635,Tools and machinery wear so far,asset
800,Suppliers we owe,liability
820,GST,liability
825,GST on unpaid invoices and bills,liability
850,PAYE owed,liability
851,KiwiSaver owed,liability
853,Wages owed,liability
854,ESCT owed,liability
900,Owner's funds put in,equity
910,Owner's drawings,equity
200,Sales invoiced,income
210,Joinery sales,income
260,Interest received,income
400,Timber and materials,expense
410,Workshop rent,expense
420,Power and phone,expense
430,Wages,expense
431,Employer KiwiSaver,expense
440,Bank fees,expense
450,GST rounding,expense
460,Vehicle costs,expense
470,Insurance,expense
480,Wear of tools and machinery,expense
`;

export const roles = {
  tax: '820',
  tax_pending: '825',
  tax_rounding: '450',
  receivable: '620',
  payable: '800',
  sales: '200',
  gateway_clearing: '610',
};

export const payrollAccounts = {
  wages: '430',
  employer_retirement: '431',
  tax_payable: '850',
  employer_contribution_tax_payable: '854',
  retirement_payable: '851',
  net_pay_payable: '853',
};

export const payAmounts = {
  wages: 480000n,
  employer_retirement: 14400n,
  tax_payable: 91240n,
  employer_contribution_tax_payable: 2520n,
  retirement_payable: 26280n,
  net_pay_payable: 374360n,
};

export function money(cents: bigint): string {
  const size = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${size / 100n}.${String(size % 100n).padStart(2, '0')}`;
}

export const gstIn = (cents: bigint) => (cents * 3n * 2n + (cents < 0n ? -23n : 23n)) / 46n;

const iso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (year: number, month: number, day: number) => iso(new Date(Date.UTC(year, month, day)));
export const addDays = (date: string, days: number) => iso(new Date(Date.parse(date) + days * 86_400_000));
const parts = (date: string) => date.split('-').map(Number) as [number, number, number];

export function inMonth(date: string, months: number, day: number): string {
  const [year, month] = parts(date);
  return utc(year, month - 1 + months, day);
}

const monthEnd = (date: string, months: number) => inMonth(date, months + 1, 0);

export function calendar(today: string) {
  let lastEnd = monthEnd(today, -1);
  if (parts(lastEnd)[1] % 2 === 0) lastEnd = monthEnd(today, -2);
  const opening = monthEnd(lastEnd, -12);
  const periods = [0, 1, 2, 3, 4, 5, 6].map((number) => monthEnd(opening, number * 2));
  return { today, opening, registeredFrom: inMonth(opening, -1, 1), periods };
}

export const suppliers = ['Example Timber Supplies', 'Sample Hardware', 'Invented Glass Works'].map((name) => ({
  name,
  email: `${name.toLowerCase().replaceAll(' ', '-')}@example.invalid`,
  country: 'NZ',
  addressLines: ['2 Example Street', 'Invented Town'],
}));

export function openItems(opening: string) {
  const item = (kind: 'invoice' | 'bill', number: string, party: string, cents: bigint) => ({
    kind,
    number,
    party,
    cents,
    date: inMonth(opening, 0, 8),
    due: inMonth(opening, 1, 8),
    account: kind === 'invoice' ? '210' : '400',
  });
  return [
    item('invoice', 'INV-0101', 'Example Cafe Fit-outs', 230000n),
    item('invoice', 'INV-0102', 'Example Homes', 172500n),
    item('invoice', 'INV-0103', 'Sample Property Trust', 92000n),
    item('bill', 'B-771', 'Example Timber Supplies', 115000n),
    item('bill', 'B-772', 'Sample Hardware', 69000n),
    item('bill', 'B-773', 'Invented Glass Works', 34500n),
  ];
}

export function openItemsFile(opening: string): string {
  const rows = openItems(opening).map(({ kind, number, party, date, account, cents, due }) =>
    [kind, number, party, date, account, kind === 'invoice' ? 'standard_sale' : 'standard_purchase', money(cents),
      money(gstIn(cents)), kind === 'bill' ? 'held' : '', due].join(','));
  return ['kind,number,party,date,account,code,gross,tax,supply_info,due_date', ...rows, ''].join('\n');
}

export const openingGst = 214000n;

export function openingBalances(opening: string): string {
  const amounts = (kind: string) => openItems(opening).filter((item) => item.kind === kind).map((item) => item.cents);
  const sum = (cents: bigint[]) => cents.reduce((total, amount) => total + amount, 0n);
  const balances: [string, bigint][] = [
    ['100', 1850000n],
    ['110', 600000n],
    ['620', sum(amounts('invoice'))],
    ['630', 1400000n],
    ['635', -280000n],
    ['800', -sum(amounts('bill'))],
    ['820', -openingGst],
    ['825', sum(amounts('bill').map(gstIn)) - sum(amounts('invoice').map(gstIn))],
  ];
  balances.push(['900', -balances.reduce((total, [, cents]) => total + cents, 0n)]);
  const rows = balances.map(([code, cents]) => `${code},${cents > 0n ? money(cents) : ''},${cents < 0n ? money(-cents) : ''}`);
  return ['code,debit,credit', ...rows, ''].join('\n');
}

export type Invoice = {
  number: string;
  customer: string;
  what: string;
  date: string;
  due: string;
  cents: bigint;
  payment?: { date: string; cents: bigint; gateway: string };
  credit?: bigint;
};

export function invoices({ today, opening }: ReturnType<typeof calendar>): Invoice[] {
  const customers = ['Example Homes', 'Example Cafe Fit-outs', 'Sample Property Trust', 'Placeholder Dental Rooms'];
  const list: Invoice[] = [];
  let number = 1001;
  const add = (what: string, date: string, due: string, cents: bigint, more: Partial<Invoice> = {}) =>
    list.push({ number: `S-${number++}`, customer: customers[number % customers.length]!, what, date, due, cents, ...more });
  const paid = (date: string, cents: bigint, gateway = 'online-card') => ({ payment: { date, cents, gateway } });
  for (let month = 1; inMonth(opening, month, 24) < addDays(today, -20); month++) {
    const date = inMonth(opening, month, 5);
    const cents = 207000n + BigInt(month % 4) * 46000n;
    add('Kitchen cabinet doors', date, addDays(date, 14), cents, paid(addDays(date, 12), cents));
  }
  add('Bathroom vanity', addDays(today, -45), addDays(today, -25), 195500n);
  const part = addDays(today, -30);
  add('Shop counter', part, addDays(part, 14), 460000n, paid(addDays(today, -18), 200000n));
  add('Window seat', addDays(today, -6), addDays(today, 14), 138000n);
  add('Stair handrail', addDays(today, -15), addDays(today, 5), 115000n, paid(addDays(today, -4), 115000n, 'card-terminal'));
  add('Pantry shelving', addDays(today, -12), addDays(today, 8), 80500n, { credit: 11500n });
  return list;
}

export function payRuns({ today }: ReturnType<typeof calendar>): string[] {
  const dates = [-2, -1, 0].map((month) => inMonth(today, month, 20)).filter((date) => date < today);
  return dates.slice(-2);
}

export const isHeld = (invoice: Invoice) => invoice.credit !== undefined || invoice.payment?.gateway === 'card-terminal';

export function bankLines(dates: ReturnType<typeof calendar>): Line[] {
  const { today, opening } = dates;
  const lines: Line[] = [];
  const add = (bank: Line['bank'], date: string, cents: bigint, details: string, ...to: Line['parts']) => {
    if (date <= opening || date >= today) return;
    lines.push({ bank, date, cents, details: `${details} ref ${String(lines.length + 1).padStart(4, '0')}`, parts: to });
  };
  const coded = (bank: Line['bank'], date: string, cents: bigint, details: string, account: string, tax: string) =>
    add(bank, date, cents, details, { account, tax, cents });
  const pays = (date: string, cents: bigint, details: string, document: string) =>
    add('100', date, cents, details, { document, cents });

  for (let month = 1; inMonth(opening, month, 1) < today; month++) {
    const on = (day: number) => inMonth(opening, month, day);
    const vary = BigInt((month * 7) % 11);
    coded('100', on(1), -184000n, 'Workshop rent', '410', 'standard_purchase');
    coded('100', on(3), 632500n + vary * 23000n, 'Example Homes joinery', '210', 'standard_sale');
    coded('100', on(6), -(178250n + vary * 4600n), 'Example Timber Supplies', '400', 'standard_purchase');
    coded('100', on(9), -(18400n + vary * 230n), 'Sample Power and Phone', '420', 'standard_purchase');
    coded('100', on(11), -(9200n + vary * 575n), 'Fuel', '460', 'standard_purchase');
    coded('100', on(14), 345000n + vary * 11500n, 'Sample Property Trust joinery', '210', 'standard_sale');
    coded('100', on(16), -(96600n + vary * 2300n), 'Sample Hardware', '400', 'standard_purchase');
    coded('100', on(18), -350000n, 'Owner drawings', '910', 'outside');
    coded('100', on(22), 218500n + vary * 9200n, 'Placeholder Dental Rooms fit-out', '210', 'standard_sale');
    coded('100', on(25), -150000n, 'To tax savings', '120', 'outside');
    coded('110', on(25), 150000n, 'From cheque account', '120', 'outside');
    coded('100', on(27), -1250n, 'Account fee', '440', 'exempt');
    coded('110', on(28), 1417n + vary * 9n, 'Interest', '260', 'exempt');
    if (month % 3 === 1) coded('100', on(20), -69000n, 'Sample Insurance premium', '470', 'standard_purchase');
  }

  const [first] = [inMonth(opening, 1, 12)];
  pays(first, 230000n, 'Example Cafe Fit-outs INV-0101', 'INV-0101');
  pays(inMonth(opening, 2, 12), 72500n, 'Example Homes part payment', 'INV-0102');
  pays(first, -115000n, 'Example Timber Supplies B-771', 'B-771');
  pays(inMonth(opening, 2, 13), -30000n, 'Sample Hardware part payment', 'B-772');
  for (const invoice of invoices(dates)) {
    const { payment, number } = invoice;
    if (!payment || isHeld(invoice)) continue;
    coded('100', addDays(payment.date, 2), payment.cents, `Online card payout ${number}`, '610', 'outside');
  }
  for (const date of payRuns(dates)) {
    const { tax_payable: tax, employer_contribution_tax_payable: esct, retirement_payable: saver } = payAmounts;
    coded('100', date, -payAmounts.net_pay_payable, 'Wages', '853', 'outside');
    add('100', inMonth(date, 1, 20), -(tax + esct + saver), 'Inland Revenue payroll',
      { account: '850', tax: 'outside', cents: -tax },
      { account: '854', tax: 'outside', cents: -esct },
      { account: '851', tax: 'outside', cents: -saver });
  }
  return lines.sort((a, b) => a.date.localeCompare(b.date));
}

export function statement(lines: Line[]): string {
  const rows = lines.map(({ date, cents, details }) => `${date.split('-').reverse().join('/')},${money(cents)},${details}`);
  return ['Date,Amount,Details', ...rows, ''].join('\n');
}
