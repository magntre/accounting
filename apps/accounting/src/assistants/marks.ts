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

export type Results = {
  list_accounts: Accounts;
  list_bank_accounts: BankAccounts;
  list_bank_lines: BankLines;
  trial_balance: TrialBalance;
  account_lines: AccountLinesPage;
  profit_and_loss: ProfitAndLoss;
  balance_sheet: BalanceSheet;
  coding_choices: CodingChoices;
  prepare_coding: CodingProposal;
  prepare_conversion: ConversionProposal;
  year_marked_final: FinalYears;
  list_refused_bookings: RefusedBrief;
};

export type ToolName = keyof Results;

type Mark = 'theirs' | 'named' | 'ours';

type HasText<T> = T extends string
  ? string extends T
    ? true
    : false
  : T extends readonly (infer Item)[]
    ? HasText<Item>
    : T extends object
      ? true extends { [Name in keyof T]-?: HasText<NonNullable<T[Name]>> }[keyof T]
        ? true
        : false
      : false;

type Marks<T> = [T] extends [string]
  ? Mark
  : [T] extends [readonly (infer Item)[]]
    ? readonly [Marks<NonNullable<Item>>]
    : { [Name in keyof T as true extends HasText<NonNullable<T[Name]>> ? Name : never]-?: Marks<NonNullable<T[Name]>> };

const account = { code: 'ours', name: 'named', type: 'ours' } as const;
const money = { amount: 'ours', currency: 'ours' } as const;
const figure = { amount: money, earlier: money, change: money, months: [money] } as const;
const unsettled = { postings: [{ key: 'ours', date: 'ours', refusal: 'ours' }] } as const;
const balance = { currency: 'ours', debit: money, credit: money } as const;
const unconverted = { code: 'ours', name: 'named', currency: 'ours', debit: money, credit: money } as const;
const section = {
  ...figure,
  key: 'ours',
  lines: [{ ...figure, key: 'ours', name: 'named', box: 'named', accounts: [{ ...figure, code: 'ours', name: 'named' }] }],
} as const;
const document = { id: 'ours', number: 'theirs', party: 'theirs', date: 'ours', outstanding: money } as const;
const coded = { account: 'ours', tax: 'ours', reason: 'ours', date: 'ours', text: 'theirs' } as const;

export const marks: { [Name in ToolName]: Marks<Results[Name]> } = {
  list_accounts: { accounts: [account] },
  list_bank_accounts: { accounts: [{ id: 'ours', code: 'ours', label: 'named', currency: 'ours', firstDate: 'ours' }] },
  list_bank_lines: {
    lines: [{ id: 'ours', date: 'ours', amount: money, description: 'theirs', excluded: 'theirs' }],
    next: 'ours',
  },
  trial_balance: {
    date: 'ours',
    currency: 'ours',
    lockedThrough: 'ours',
    accounts: [{ code: 'ours', name: 'named', type: 'ours', ledgerKey: 'ours', currency: 'ours', debit: money, credit: money }],
    totals: [{ currency: 'ours', debits: money, credits: money }],
    unsettled,
    closedThrough: 'ours',
  },
  account_lines: {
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
      },
    ],
    next: 'ours',
    lockedThrough: 'ours',
    unsettled,
    closedThrough: 'ours',
  },
  profit_and_loss: {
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
    bookedLater: [{ code: 'ours', name: 'named', entries: [{ date: 'ours', bookedOn: 'ours', kind: 'ours', amount: money }], totals: [money] }],
    date: 'ours',
    comparedWith: 'ours',
    currency: 'ours',
    sections: [section],
    difference: figure,
    unconverted: [unconverted],
    converted: [{ ...unconverted, value: money, rate: 'ours', rateDate: 'ours' }],
    unsettled,
    closedThrough: 'ours',
  },
  coding_choices: {
    taxCodes: [{ code: 'ours', label: 'ours', reasons: [{ code: 'ours', label: 'ours' }] }],
    accounts: [{ ...account, role: 'ours', last: { tax: 'ours', reason: 'ours', date: 'ours', text: 'theirs' }, usual: { tax: 'ours', of: 'ours' }, holds: ['ours'] }],
    documents: [document],
    foreignDocuments: [document],
    billed: [{ id: 'ours', number: 'theirs', party: 'theirs', total: money, account: 'ours', refundedFrom: 'ours' }],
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
    rate: { quoted: 'ours', date: 'ours', source: 'named' },
    entry: [{ code: 'ours', name: 'named', amount: money }],
    tax: [{ code: 'ours', net: money, tax: money, gross: money }],
    paid: [{ number: 'theirs', amount: money, tax: money, exchange: money }],
    exchange: money,
    transfer: { code: 'ours', name: 'named', otherSide: 'ours' },
    contact: { id: 'ours', name: 'theirs' },
    note: 'theirs',
    warnings: ['theirs'],
    hints: ['ours'],
    moved: { bookedOn: 'ours', years: { counts: 'ours', not: 'ours' }, gst: { periodEnd: 'ours' } },
    expires: 'ours',
  },
  prepare_conversion: {
    date: 'ours',
    home: 'ours',
    sold: money,
    bought: money,
    rate: { quoted: 'ours', date: 'ours', source: 'named' },
    entry: [{ code: 'ours', name: 'named', amount: money }],
    moved: { bookedOn: 'ours', years: { counts: 'ours', not: 'ours' }, gst: { periodEnd: 'ours' } },
    expires: 'ours',
  },
  year_marked_final: { markedFinalThrough: 'ours' },
  list_refused_bookings: { bookings: [{ kind: 'ours', date: 'ours', amounts: [{ total: money }], reason: 'ours', action: 'ours' }] },
};

function paths(held: unknown, at: string, wanted: Mark[]): string[] {
  if (typeof held === 'string') return wanted.includes(held as Mark) ? [at] : [];
  if (Array.isArray(held)) return paths(held[0], `${at}[]`, wanted);
  return Object.entries(held as object).flatMap(([name, under]) => paths(under, at ? `${at}.${name}` : name, wanted));
}

export const writtenByOthers = (tool: ToolName, ...wanted: Mark[]): string[] => paths(marks[tool], '', wanted);
