export const routes = {
  providers: 'api/signin/providers',
  signIn: 'api/signin',
  session: 'api/session',
  accounts: 'api/accounts',
  accountsImport: 'api/accounts/import',
  opening: 'api/opening',
  waitingPostings: 'api/postings/waiting',
  bankAccounts: 'api/bank/accounts',
  bankLines: 'api/bank/accounts/:id/lines',
  rates: 'api/rates',
  ratesImport: 'api/rates/import',
} as const;

export type Providers = { providers: { name: string; label: string }[] };

export type SignInStart = { redirect: string };

export type SessionView = {
  user: { name: string };
  country: string;
  currency: string;
  decimals: number;
  timeZone: string;
};

export type Account = { code: string; name: string; type: string };

export type Accounts = { accounts: Account[] };

export type Imported = { added: number; renamed: number; unchanged: number };

export type Money = { amount: string; currency: string };

export type OpeningLine = { code: string; side: 'debit' | 'credit'; amount: Money };

export type OpeningPlan = { date: string; lines: OpeningLine[]; debits: Money; credits: Money; difference: Money };

export type OpeningEntry = {
  date: string;
  state: 'pending' | 'booked' | 'refused' | 'conflicted';
  entryId: string | null;
  refusal: string | null;
  reversed: boolean;
  lines: OpeningLine[];
};

export type Opening = { opening: OpeningEntry | null };

export type WaitingPostings = { count: number; minutes: number };

export type BankAccountView = {
  id: string;
  code: string;
  label: string;
  currency: string;
  decimals: number;
  firstDate: string;
  kind: 'call' | 'term' | null;
};

export type BankAccounts = { accounts: BankAccountView[] };

export type BankLine = { id: string; date: string; amount: Money; description: string; excluded: string | null; held: boolean };

export type BankLines = { lines: BankLine[]; next: string | null };

export type RateView = {
  currency: string;
  date: string;
  quote: 'home_per_foreign' | 'foreign_per_home';
  rate: string;
  source: string;
};

export type Rates = { rates: RateView[]; next: string | null };

export type RatesImported = { added: number; corrected: number; unchanged: number };
