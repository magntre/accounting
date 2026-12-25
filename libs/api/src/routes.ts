export const routes = {
  providers: 'api/signin/providers',
  signIn: 'api/signin',
  session: 'api/session',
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
