export const routes = {
  providers: 'api/signin/providers',
  signIn: 'api/signin',
  session: 'api/session',
  accounts: 'api/accounts',
  accountsImport: 'api/accounts/import',
  opening: 'api/opening',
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
