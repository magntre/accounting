import type { BalanceSheet, BankReconciliation, CashMonths, Figure, FxPosition, Money, Owed, PartyTotals, ProfitAndLoss, ReconciliationCause, ReconciliationWhy, TrialBalance, Unsettled, YearEnd } from '../../../../libs/api/src/routes.ts';
import { writeCsv, type Cell } from '../csv.ts';
import { formatAmount, knownCurrency } from '../money.ts';
import type { GeneralLedger, GeneralLedgerLine } from './general-ledger.ts';
import { ages } from './owed.ts';
import type { Marked } from './year-end-kept.ts';

type Noted = { unsettled: Unsettled; final: boolean; closedThrough: string | null };

function amount(money: Money | null): Cell {
  if (!money) return '';
  if (!knownCurrency(money.currency)) return `${money.amount} minor units`;
  return { number: formatAmount(BigInt(money.amount), money.currency) };
}

function unbooked({ count, postings }: Unsettled): string {
  const inState = (wanted: string) => postings.filter(({ state }) => state === wanted).length;
  const all = count <= postings.length;
  const some = (number: number, one: string, many: string) =>
    number ? `${all ? '' : 'at least '}${number} ${number === 1 ? `posting up to this date ${one}` : `postings up to this date ${many}`}` : '';
  const faults = [
    some(inState('refused'), 'was refused by the ledger', 'were refused by the ledger'),
    some(inState('conflicted'), 'differs from what the ledger holds', 'differ from what the ledger holds'),
  ];
  if (all) return [...faults, some(inState('pending'), 'is waiting to be booked in the ledger', 'are waiting to be booked in the ledger')].filter(Boolean).join('; ');
  return [`${count} postings up to this date are not booked in the ledger`, ...faults].filter(Boolean).join('; ');
}

const closedNote = (through: string | null) => (through ? `the books are closed through ${through}` : '');

function notes({ unsettled, final, closedThrough }: Noted, end: string, oneMoment = true, openBecause?: string): string {
  const waiting = unbooked(unsettled);
  const shut = closedThrough !== null && end <= closedThrough;
  const open = final || (shut && !openBecause) ? '' : `not final: ${openBecause ?? 'the ledger can still take entries for this period'}`;
  const piecemeal = oneMoment ? '' : 'accounts of the chart only, read one by one and not at one moment';
  return [waiting, open, closedNote(closedThrough), piecemeal].filter(Boolean).join('; ');
}

function noted(header: string[], rows: Cell[][], note: string): string {
  const alone = header.map((column) => (column === 'note' ? note : ''));
  return writeCsv(header, rows.length || !note ? rows : [alone]);
}

export function trialBalanceCsv(report: TrialBalance): string {
  const { accounts, totals, oneMoment } = report;
  const note = notes(report, report.date, oneMoment);
  return noted(
    ['code', 'name', 'type', 'currency', 'debit', 'credit', 'note'],
    [
      ...accounts.map(({ code, name, type, ledgerKey, currency, debit, credit }) => [
        code ?? '',
        name ?? `not ours: ${ledgerKey}`,
        type ?? '',
        currency,
        amount(debit),
        amount(credit),
        note,
      ]),
      ...totals.map(({ currency, debits, credits }) => ['', 'Total', '', currency, amount(debits), amount(credits), note]),
    ],
    note,
  );
}

function importedNote(imported: ProfitAndLoss['imported'], before: string): string {
  const columns = [imported?.amount && 'amount', imported?.earlier && before].filter(Boolean);
  const taken = columns.length ? `${columns.join(' and ')}: from an imported file, not proved against the books` : '';
  const left = imported?.notAdded ? 'the books also hold amounts for an imported year, which are not added' : '';
  return [taken, left].filter(Boolean).join('; ');
}

async function* notedParts(
  header: string[],
  chunks: AsyncIterable<GeneralLedgerLine[]>,
  note: string,
  row: (line: GeneralLedgerLine) => Cell[],
): AsyncGenerator<string> {
  let head = writeCsv(header, []);
  for await (const lines of chunks) {
    yield `${head}${writeCsv(header, lines.map(row)).slice(writeCsv(header, []).length)}`;
    head = '';
  }
  if (head) yield noted(header, [], note);
}

function named(documents: GeneralLedgerLine['documents']): string {
  const each = documents.map(({ id, kind, number }) => [number ? `${kind} ${number}` : id, `${kind} ${number || 'with no number'}`] as const);
  return [...new Map(each).values()].join('; ');
}

const reconciled: Record<ReconciliationWhy, string> = {
  uncoded: 'bank line not coded',
  held: 'bank line held',
  left_out: 'bank line left out',
  waiting: 'booking on its way to the ledger',
  refused: 'booking the ledger did not take',
  entry_later: 'bank line booked after this day',
  line_later: 'booked before the bank took it',
  no_line: 'in the books with no bank line',
  differs: 'entry differs from its bank line',
};

const likely: Record<ReconciliationCause, string> = {
  no_opening: 'no opening balance',
  opening: 'a wrong opening balance',
  missing_lines: 'days missing from the bank lines',
  left_out: 'a line left out that the bank never had',
};

export function bankReconciliationCsv(report: BankReconciliation): string {
  const { account, date, statement, difference, unexplained, books, groups, currency } = report;
  const causes = report.causes.map((cause) => likely[cause]).join(' or ');
  const because = causes && `not explained, perhaps by ${causes}${report.newestLine ? `; newest bank line ${report.newestLine}` : ''}`;
  const note = [because, unbooked(report.unsettled), closedNote(report.closedThrough)].filter(Boolean).join('; ');
  const row = (what: string, figure: Money | null, on = '', other = '', description = '') =>
    [account.code, account.label, what, on, other, description, currency, amount(figure), note];
  return writeCsv(
    ['code', 'account', 'what', 'date', 'other date', 'description', 'currency', 'amount or what it adds to the difference', 'note'],
    [
      row(statement ? `balance on the statement, ${statement.from === 'typed' ? 'typed' : 'from the bank feed'}` : 'no balance on the statement given', statement?.amount ?? null, date),
      row('balance in the books', books, date),
      row('difference', difference),
      ...groups.flatMap(({ why, total, items }) => [
        ...items.map((item) => row(reconciled[why], item.amount, item.date, item.otherDate ?? '', item.description)),
        row(`total: ${reconciled[why]}`, total),
      ]),
      row('not explained', unexplained),
    ],
  );
}

export function partyTotalsCsv(report: PartyTotals): string {
  const { from, to, yearFrom, currency, unconverted } = report;
  const other = unconverted.length ? `amounts in ${unconverted.join(' and ')} are not counted` : '';
  const note = [other, notes(report, to, false)].filter(Boolean).join('; ');
  const sides = [['sales', report.sales], ['spending', report.spending]] as const;
  return writeCsv(
    ['side', 'name', 'currency', `${from} to ${to}`, `${yearFrom} to ${to}`, 'note'],
    sides.flatMap(([side, { rows, total }]) => [
      ...rows.map(({ name, period, year }) => [side, name ?? 'no name', currency, amount(period), amount(year), note]),
      [`total: ${side}`, '', currency, amount(total.period), amount(total.year), note],
    ]),
  );
}

export function cashMonthsCsv(report: CashMonths): string {
  const { months, currency, unconverted, moneyIn, moneyOut } = report;
  const other = unconverted.length ? `amounts in ${unconverted.join(' and ')} are not counted` : '';
  const moved = report.changedWhileReading ? 'the end figure differs from the ledger balance: export again' : '';
  const missing = notCodedNote(report.uncoded);
  const note = [missing, other, moved, notes(report, report.to, false)].filter(Boolean).join('; ');
  const line = (row: string, code: string, name: string, figures: Money[], total: Money | null) =>
    [row, code, name, currency, ...figures.map(amount), amount(total), note];
  const sides = ([['money in', moneyIn], ['money out', moneyOut]] as const).flatMap(([side, { rows, total }]) => [
    ...rows.map(({ code, name, months: figures, total: all }) => line(side, code, name, figures, all)),
    line(`total: ${side}`, '', '', total.months, total.total),
  ]);
  const apart = ([['on its way between your accounts', report.between], ['moved to or from accounts in other currencies', report.exchanged]] as const)
    .flatMap(([row, figures]) => {
      const total = figures.reduce((sum, { amount }) => sum + BigInt(amount), 0n);
      return figures.some(({ amount }) => amount !== '0') ? [line(row, '', '', figures, { amount: String(total), currency })] : [];
    });
  return writeCsv(
    ['row', 'code', 'name', 'currency', ...months.map(({ from, to }) => `${from} to ${to}`), 'total', 'note'],
    [
      line('at the start', '', '', report.start, null),
      line('opening balances', '', '', report.opened, null),
      ...apart,
      ...sides,
      line('at the end', '', '', report.end, null),
    ],
  );
}

export function accountLinesCsv(report: GeneralLedger): AsyncGenerator<string> {
  const note = notes(report, report.to);
  const header = 'date,code,name,entry,entry id,currency,debit,credit,note,description,contact,line note'.split(',');
  return notedParts(header, report.chunks(), note, (line) => {
    const written = amount({ amount: line.amount, currency: line.currency });
    const debit = line.side === 'SIDE_DEBIT';
    const said = [line.description, ...line.documents.map(({ kind, number, party }) => `${kind} ${number || 'with no number'} ${party}`)];
    return [
      line.date,
      line.code,
      line.name,
      line.key,
      line.entryId,
      line.currency,
      debit ? written : '',
      debit ? '' : written,
      note,
      said.filter(Boolean).join('; '),
      line.contact,
      line.note,
    ];
  });
}

export function generalLedgerCsv(report: GeneralLedger): AsyncGenerator<string> {
  const unbalanced = report.balanced
    ? ''
    : 'debits and credits differ: the books changed during the export or an entry uses an account outside the chart';
  const piecemeal = 'accounts of the chart only, read separately and not at one moment';
  const note = [notes(report, report.to), piecemeal, unbalanced].filter(Boolean).join('; ');
  const header = 'date,code,name,description,contact,document,debit,credit,currency,home amount,entry id,note,line note';
  return notedParts(header.split(','), report.chunks(), note, (line) => {
    const written = amount({ amount: line.amount, currency: line.currency });
    const debit = line.side === 'SIDE_DEBIT';
    const listed = (values: string[]) => [...new Set(values.filter(Boolean))].join('; ');
    return [
      line.date,
      line.code,
      line.name,
      line.description,
      listed([line.contact, ...line.documents.map(({ party }) => party)]),
      named(line.documents),
      debit ? written : '',
      debit ? '' : written,
      line.currency,
      line.currency === report.homeCurrency ? written : '',
      line.entryId,
      note,
      line.note,
    ];
  });
}

function notCodedNote(lines: number): string {
  if (lines === 1) return '1 bank line not coded yet is not in these figures';
  return lines ? `${lines} bank lines not coded yet are not in these figures` : '';
}

function statementCsv(
  report: ProfitAndLoss | BalanceSheet,
  before: string,
  totals: [string, Figure][],
  months: string[] = [],
  after: Cell[][] = [],
): string {
  const { sections, unconverted, currency, changedWhileReading, oneMoment } = report;
  const converted = 'converted' in report ? report.converted : [];
  const changed = changedWhileReading ? 'the books changed while they were read' : '';
  const byRate = 'converted' in report && converted.length + unconverted.length > 0;
  const why = report.imported?.amount || report.imported?.earlier ? 'an import can be withdrawn' : byRate ? 'a rate can be added or corrected later' : undefined;
  const note = [notCodedNote(report.uncoded), notes(report, 'date' in report ? report.date : report.to, oneMoment, why), changed, importedNote(report.imported, before)].filter(Boolean).join('; ');
  const row = (section: string, line: string, box: string | null, code: string, name: string, figure: Figure) => [
    section,
    line,
    box ?? '',
    code,
    name,
    currency,
    amount(figure.amount),
    amount(figure.earlier),
    amount(figure.change),
    note,
    ...months.map((_, at) => amount(figure.months![at])),
  ];
  return writeCsv(
    ['section', 'line', 'box', 'code', 'name', 'currency', 'amount', before, 'change', 'note', ...months],
    [
      ...sections.flatMap((section) => [
        ...section.lines.flatMap((line) => [
          ...line.accounts.map((account) => row(section.key, line.name, line.box, account.code, account.name, account)),
          row(section.key, line.name, line.box, '', 'Line total', line),
        ]),
        row(section.key, '', null, '', 'Section total', section),
      ]),
      ...totals.map(([name, figure]) => row('', '', null, '', name, figure)),
      ...converted.map((held) => [
        'converted at closing rate',
        '',
        '',
        held.code,
        held.name,
        held.currency,
        held.yearEarlier ? '' : amount(held.debit ?? held.credit),
        held.yearEarlier ? amount(held.debit ?? held.credit) : '',
        '',
        `${held.debit ? 'debit' : 'credit'}, in its line at ${formatAmount(BigInt(held.value.amount), held.value.currency)} ${held.value.currency}, rate ${held.rate} ${held.quote} of ${held.rateDate}`,
        ...months.map(() => ''),
      ]),
      ...unconverted.map((held) => [
        'not converted',
        '',
        '',
        held.code,
        held.name,
        held.currency,
        held.yearEarlier ? '' : amount(held.debit ?? held.credit),
        held.yearEarlier ? amount(held.debit ?? held.credit) : '',
        '',
        `${held.debit ? 'debit' : 'credit'}, not in the totals`,
        ...months.map(() => ''),
      ]),
      ...after,
    ],
  );
}

export function profitAndLossCsv(report: ProfitAndLoss): string {
  const totals: [string, Figure][] = [
    ['Gross profit', report.grossProfit],
    ['Net profit before tax', report.netProfit],
    ['Net profit after tax', report.netProfitAfterTax],
  ];
  const months = report.months.map(({ from, to }) => `${from} to ${to}`);
  return statementCsv(report, 'year earlier', totals, months);
}

const bookedAfter = (bookedOn: string) => `booked on ${bookedOn}, after the date of this report`;

const undated = 'no due date, so its age is counted from its date';

export function owedCsv(report: Owed): string {
  const note = notes(report, report.date, report.oneMoment);
  const sides = [['owed to us', report.receivable], ['owed by us', report.payable]] as const;
  const rows = sides.flatMap(([side, { contacts, totals, control, bookedLater, notInBooks = [] }]) => [
    ...contacts.flatMap(({ name, documents }) =>
      documents.map(({ number, date, dueDate, age, currency, owing, notBooked }) => [
        side,
        name,
        number,
        date,
        dueDate ?? '',
        currency,
        ...ages.map((key) => (key === age ? amount(owing) : '')),
        amount(owing),
        amount(notBooked),
        [dueDate ? '' : undated, note].filter(Boolean).join('; '),
      ]),
    ),
    ...notInBooks.map(({ number, party, total }) => [
      side,
      party,
      number,
      '',
      '',
      total.currency,
      ...ages.map(() => ''),
      '',
      '',
      `not in the books, so not counted: ${amountText(total)}`,
    ]),
    ...totals.map((total) => [
      side,
      'Total',
      '',
      '',
      '',
      total.currency,
      ...ages.map((key) => amount(total[key])),
      amount(total.owing),
      amount(total.notBooked),
      note,
    ]),
    ...control.flatMap(({ currency, ledger, difference }) =>
      ([['Control account', ledger], ['Difference', difference]] as const).map(([label, money]) => [
        side,
        label,
        '',
        '',
        '',
        currency,
        ...ages.map(() => ''),
        amount(money),
        '',
        note,
      ]),
    ),
    ...(bookedLater?.entries ?? []).map(({ date, bookedOn, kind, amount: late }) => [
      side,
      `Booked later: ${kind}`,
      '',
      date,
      '',
      late.currency,
      ...ages.map(() => ''),
      amount(late),
      '',
      bookedAfter(bookedOn),
    ]),
  ]);
  const header = ['side', 'contact', 'number', 'date', 'due date', 'currency'];
  return noted([...header, 'not yet due', '1 to 30', '31 to 60', '61 to 90', 'over 90', 'owing', 'paid not booked', 'note'], rows, note);
}

export function balanceSheetCsv(report: BalanceSheet): string {
  const late = (report.bookedLater ?? []).flatMap(({ code, name, entries }) =>
    entries.map(({ date, bookedOn, kind, amount: moved }) => [
      'booked later',
      `${kind} dated ${date}`,
      '',
      code,
      name,
      moved.currency,
      amount(moved),
      '',
      '',
      bookedAfter(bookedOn),
    ]),
  );
  return statementCsv(report, 'previous balance date', [['Assets less liabilities and equity', report.difference]], [], late);
}

const disagrees = {
  profit: 'the net profit of the boxes differs from the profit and loss by',
  balance: "total assets less total liabilities differs from owners' equity by",
};

const toLookAt = {
  no_report_line: 'no report line is chosen for this account: it is in the box for its type',
  general_line: 'this bank account has the general line of its type chosen: it is not in the box for cash',
  netted: 'one entry both adds to and takes from fixed assets, this account the one taken from: check what box 54 holds of it',
  credited: 'money came back or was moved out of this account: check the box',
  earlier_reversed: 'an entry of an earlier year was reversed on this account in this one: check the box',
  other_currency: 'entries on this account in another currency are not in its box',
  opened_in_year: 'the books start inside the year: income and expenses before that are not here, and additions, dividends and drawings are not filled from the books',
  opened_with_figures: 'the books start inside the year: the opening balances hold income and expenses from before that, so do not add those again, and additions, dividends and drawings are not filled from the books',
  imported_year: 'the year holds imported figures: additions, dividends and drawings are not filled from the books',
  exceptional: 'an exceptional item takes more out of this account than it holds, or the account has left the boxes',
  not_depreciated: 'no depreciation is booked on this fixed asset in this year',
  no_closing_value: 'foreign balances could not be valued at the end of the year',
  closing_value_later: 'foreign balances are valued at the end of the year once it has ended',
  uncoded: 'bank lines up to the end of the year are not coded',
};

const amountText = ({ amount, currency }: Money) => `${formatAmount(BigInt(amount), currency)} ${currency}`;

export function yearEndCsv(report: YearEnd, marked?: Marked): string {
  const { boxes, checks, unconverted, currency, to, oneMoment, changedWhileReading } = report;
  const imported = report.imported?.amount;
  const why = imported ? 'an import can be withdrawn' : undefined;
  const failed = checks
    .filter(({ difference }) => difference.amount !== '0')
    .map(({ key, difference }) => `${disagrees[key]} ${formatAmount(BigInt(difference.amount), difference.currency)}`);
  const note = [
    ...failed,
    unconverted.length ? 'some foreign amounts are not in the boxes' : '',
    marked ? `figures as marked final on ${marked.day} by ${marked.by}${marked.takenBack ? ', since taken back' : ''}` : '',
    notes(marked && !marked.takenBack ? { ...report, final: true } : report, to, oneMoment, why),
    changedWhileReading ? 'the books changed while they were read' : '',
    imported ? 'holds figures from an imported file, not proved against the books' : '',
  ].filter(Boolean).join('; ');
  return writeCsv(
    ['form', 'box', 'name', 'code', 'account', 'currency', 'amount', 'note'],
    [
      ...boxes.flatMap((box) => {
        const row = (code: string, account: string, value: Money | null, said: string): Cell[] =>
          [report.form.name, box.box, box.name, code, account, currency, amount(value), said];
        const said = box.typed ? ['typed by hand', note].filter(Boolean).join('; ') : note;
        const filled = box.amount ? said : 'not filled from the books: not zero';
        return [...box.accounts.map((held) => row(held.code, held.name, held.amount, said)), row('', 'Box total', box.amount, filled)];
      }),
      ...(report.foreign ?? []).map((held) => [
        'foreign balance',
        '',
        held.kind,
        held.code,
        held.name,
        held.currency,
        amount(held.balance),
        `carried ${amountText(held.carried)}, at the closing rate ${amountText(held.value)}`,
      ]),
      ...report.look.map(({ key, account, why, lines }) => {
        const said = lines ? notCodedNote(lines) : why ? `${toLookAt[key]}: ${why}` : toLookAt[key];
        return ['look at', '', '', account?.code ?? '', account?.name ?? '', '', '', said];
      }),
      ...unconverted.map((held) => [
        'not converted',
        '',
        '',
        held.code,
        held.name,
        held.currency,
        amount(held.debit ?? held.credit),
        `${held.debit ? 'debit' : 'credit'}, not in the boxes`,
      ]),
    ],
  );
}

export function fxPositionCsv({ currency, rows, difference, unsettled, closedThrough }: FxPosition): string {
  const note = [unbooked(unsettled), closedNote(closedThrough)].filter(Boolean).join('; ');
  return noted(
    ['kind', 'code', 'name', 'currency', 'balance', `carried ${currency}`, 'rate', 'quote', 'rate date', 'source', `value ${currency}`, `difference ${currency}`, 'note'],
    [
      ...rows.map((row) => [
        row.kind,
        row.code,
        row.name,
        row.currency,
        amount(row.balance),
        amount(row.carried),
        { number: row.rate },
        row.quote,
        row.rateDate,
        row.source,
        amount(row.value),
        amount(row.difference),
        note,
      ]),
      ...(rows.length ? [['', '', 'Total', '', '', '', '', '', '', '', '', amount(difference), note]] : []),
    ],
    note,
  );
}
