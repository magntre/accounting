import type {
  AccountLinesPage,
  Accounts,
  BalanceSheet,
  BankAccounts,
  BankLines,
  CodingChoices,
  CodingProposal, ConversionProposal,
  FinalYears,
  ProfitAndLoss,
  RefusedBrief,
  TrialBalance,
} from '../../../../libs/api/src/routes.ts';

export const withheld = { coding_choices: ['earlier'] } as const satisfies { coding_choices: readonly (keyof CodingChoices)[] };

export type Results = {
  list_accounts: Accounts;
  list_bank_accounts: BankAccounts;
  list_bank_lines: BankLines;
  trial_balance: TrialBalance;
  account_lines: AccountLinesPage;
  profit_and_loss: ProfitAndLoss;
  balance_sheet: BalanceSheet;
  coding_choices: Omit<CodingChoices, (typeof withheld.coding_choices)[number]>;
  prepare_coding: CodingProposal;
  prepare_conversion: ConversionProposal;
  year_marked_final: FinalYears;
  list_refused_bookings: RefusedBrief;
};

export type ToolName = keyof Results;

type Mark = 'theirs' | 'named' | 'ours';

type Marks<T> = [T] extends [string | number | boolean]
  ? Mark
  : [T] extends [readonly (infer Item)[]]
    ? readonly [Marks<NonNullable<Item>>]
    : { [Name in keyof T]-?: Marks<NonNullable<T[Name]>> };

const account = { code: 'ours', name: 'named', type: 'ours', reserved: 'ours', stopped: 'ours' } as const;
const money = { amount: 'ours', currency: 'ours' } as const;
const figure = { amount: money, earlier: money, change: money, months: [money] } as const;
const unsettled = { count: 'ours', postings: [{ key: 'ours', date: 'ours', state: 'ours', refusal: 'ours' }] } as const;
const balance = { currency: 'ours', decimals: 'ours', debit: money, credit: money } as const;
const unconverted = { code: 'ours', name: 'named', currency: 'ours', decimals: 'ours', yearEarlier: 'ours', debit: money, credit: money } as const;
const section = {
  ...figure,
  key: 'ours',
  lines: [{ ...figure, key: 'ours', name: 'named', box: 'named', accounts: [{ ...figure, code: 'ours', name: 'named' }] }],
} as const;
const document = { id: 'ours', kind: 'ours', number: 'theirs', party: 'theirs', date: 'ours', outstanding: money } as const;
const imported = { amount: 'ours', earlier: 'ours', notAdded: 'ours' } as const;
const coded = { account: 'ours', tax: 'ours', reason: 'ours', date: 'ours', text: 'theirs' } as const;

export const marks: { [Name in ToolName]: Marks<Results[Name]> } = {
  list_accounts: { accounts: [account] },
  list_bank_accounts: { accounts: [{ id: 'ours', code: 'ours', label: 'named', currency: 'ours', decimals: 'ours', firstDate: 'ours', kind: 'ours' }] },
  list_bank_lines: {
    lines: [{ id: 'ours', date: 'ours', amount: money, description: 'theirs', excluded: 'theirs', held: 'ours', gone: 'ours', changed: 'ours', coding: { state: 'ours', late: 'ours' }, files: 'ours' }],
    open: 'ours',
    held: 'ours',
    newer: 'ours',
    next: 'ours',
  },
  trial_balance: {
    oneMoment: 'ours',
    final: 'ours',
    date: 'ours',
    currency: 'ours',
    lockedThrough: 'ours',
    accounts: [{ code: 'ours', name: 'named', type: 'ours', ledgerKey: 'ours', currency: 'ours', decimals: 'ours', debit: money, credit: money }],
    totals: [{ currency: 'ours', debits: money, credits: money, balanced: 'ours', home: 'ours', decimals: 'ours' }],
    unsettled,
    closedThrough: 'ours',
  },
  account_lines: {
    changedWhileReading: 'ours',
    final: 'ours',
    account,
    from: 'ours',
    to: 'ours',
    balanceBefore: [balance],
    balanceAtEnd: [balance],
    lines: [
      {
        date: 'ours',
        entryId: 'ours',
        key: 'ours',
        kind: 'ours',
        description: 'theirs',
        bankLineId: 'ours',
        contact: 'theirs',
        note: 'theirs',
        documents: [{ id: 'ours', kind: 'ours', number: 'theirs', party: 'theirs' }],
        debit: money,
        credit: money,
        decimals: 'ours',
      },
    ],
    next: 'ours',
    lockedThrough: 'ours',
    unsettled,
    closedThrough: 'ours',
  },
  profit_and_loss: {
    imported,
    uncoded: 'ours',
    decimals: 'ours',
    oneMoment: 'ours',
    final: 'ours',
    changedWhileReading: 'ours',
    from: 'ours',
    to: 'ours',
    comparedWith: { from: 'ours', to: 'ours' },
    months: [{ from: 'ours', to: 'ours' }],
    currency: 'ours',
    sections: [section],
    grossProfit: figure,
    netProfit: figure,
    netProfitAfterTax: figure,
    unconverted: [unconverted],
    unsettled,
    closedThrough: 'ours',
  },
  balance_sheet: {
    imported,
    uncoded: 'ours',
    decimals: 'ours',
    oneMoment: 'ours',
    final: 'ours',
    changedWhileReading: 'ours',
    bookedLater: [{ code: 'ours', name: 'named', entries: [{ date: 'ours', bookedOn: 'ours', kind: 'ours', amount: money }], totals: [money] }],
    date: 'ours',
    comparedWith: 'ours',
    currency: 'ours',
    sections: [section],
    difference: figure,
    unconverted: [unconverted],
    converted: [{ ...unconverted, value: money, rate: 'ours', quote: 'ours', rateDate: 'ours' }],
    unsettled,
    closedThrough: 'ours',
  },
  coding_choices: {
    registered: 'ours',
    taxCodes: [{ code: 'ours', label: 'ours', direction: 'ours', supplyInfo: 'ours', reasons: [{ code: 'ours', label: 'ours' }] }],
    accounts: [{ ...account, role: 'ours', last: { tax: 'ours', reason: 'ours', date: 'ours', text: 'theirs' }, usual: { tax: 'ours', of: 'ours' }, holds: ['ours'] }],
    documents: [document],
    foreignDocuments: [document],
    billed: [{ id: 'ours', number: 'theirs', party: 'theirs', total: money, account: 'ours', usedBefore: 'ours', refundedFrom: 'ours' }],
    again: coded,
    alike: coded,
    split: { date: 'ours', text: 'theirs', parts: [{ account: 'ours', tax: 'ours', reason: 'ours', amount: 'ours' }] },
    transfers: {
      accounts: [{ code: 'ours', name: 'named', currency: 'ours' }],
      waiting: [{ line: 'ours', account: 'ours', date: 'ours' }],
      coded: [{ line: 'ours', account: 'ours', date: 'ours', coded: { code: 'ours', name: 'named' } }],
    },
    last: { account: 'ours', tax: 'ours', reason: 'ours', contact: { id: 'ours', name: 'theirs' } },
  },
  prepare_coding: {
    date: 'ours',
    amount: money,
    rate: { quoted: 'ours', quote: 'ours', date: 'ours', source: 'named' },
    entry: [{ code: 'ours', name: 'named', side: 'ours', amount: money }],
    tax: [{ row: 'ours', claimed: 'ours', code: 'ours', net: money, tax: money, gross: money }],
    paid: [{ row: 'ours', kind: 'ours', number: 'theirs', amount: money, tax: money, exchange: money }],
    exchange: money,
    transfer: { code: 'ours', name: 'named', otherSide: 'ours', stillOnTheWay: money },
    contact: { id: 'ours', name: 'theirs' },
    note: 'theirs',
    warnings: ['theirs'],
    hints: ['ours'],
    moved: { bookedOn: 'ours', years: { counts: 'ours', not: 'ours' }, gst: { periodEnd: 'ours', filed: 'ours', whenPaid: 'ours' } },
    expires: 'ours',
  },
  prepare_conversion: {
    apart: 'ours',
    date: 'ours',
    home: 'ours',
    sold: money,
    bought: money,
    rate: { quoted: 'ours', quote: 'ours', date: 'ours', source: 'named' },
    entry: [{ code: 'ours', name: 'named', side: 'ours', amount: money }],
    moved: { bookedOn: 'ours', years: { counts: 'ours', not: 'ours' }, gst: { periodEnd: 'ours', filed: 'ours', whenPaid: 'ours' } },
    expires: 'ours',
  },
  year_marked_final: { markedFinalThrough: 'ours' },
  list_refused_bookings: { total: 'ours', bookings: [{ kind: 'ours', date: 'ours', state: 'ours', amounts: [{ total: money, decimals: 'ours' }], reason: 'ours', action: 'ours' }] },
};

function paths(held: unknown, at: string, wanted: Mark[]): string[] {
  if (typeof held === 'string') return wanted.includes(held as Mark) ? [at] : [];
  if (Array.isArray(held)) return paths(held[0], `${at}[]`, wanted);
  return Object.entries(held as object).flatMap(([name, under]) => paths(under, at ? `${at}.${name}` : name, wanted));
}

export const writtenByOthers = (tool: ToolName, ...wanted: Mark[]): string[] => paths(marks[tool], '', wanted);
