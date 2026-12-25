import { timingSafeEqual } from 'node:crypto';
import type { Database } from '../../database/src/database.ts';
import type { Clock } from './clock.ts';
import { hashCode } from './code.ts';
import { linkAndSignIn, signIn, type Arrival } from './arrive.ts';
import { readCookie, sealer, setCookie, signInSeconds, type CookieNames } from './cookies.ts';
import { askedPage } from './pages.ts';
import { isUnreachable, newChecks, Provider, ProviderUnavailable, type Fetch } from './provider.ts';
import { endSession, findSession, sessionKey, type Session } from './sessions.ts';
import type { ProviderSettings, SessionLimits } from './settings.ts';
import { hasOtherLinkedUser } from './users.ts';

export type SignInSettings = {
  origin: URL;
  providers: ProviderSettings[];
  sessions: SessionLimits;
  cookies: CookieNames;
  pages?: readonly string[];
};

export class SignInError extends Error {
  readonly code: 'bad_request' | 'provider_unavailable';

  constructor(code: SignInError['code'], options?: ErrorOptions) {
    super(code, options);
    this.code = code;
  }
}

export type Finished = { location: string; cookies: string[]; failure?: { code: string; error?: unknown } };

export class SignIn {
  #database: Database;
  #origin: URL;
  #limits: SessionLimits;
  #now: Clock;
  #providers: Map<string, Provider>;
  #names: CookieNames;
  #cookie: ReturnType<typeof sealer>;
  #pages: readonly string[];

  constructor(database: Database, { origin, providers, sessions, cookies, pages = [] }: SignInSettings, now: Clock, fetch?: Fetch) {
    this.#database = database;
    this.#origin = origin;
    this.#limits = sessions;
    this.#now = now;
    this.#names = cookies;
    this.#pages = pages;
    this.#cookie = sealer(cookies.signIn);
    this.#providers = new Map(providers.map((settings) => [settings.name, new Provider(settings, now, fetch)]));
  }

  providers(): { name: string; label: string }[] {
    return [...this.#providers.values()].map(({ settings: { name, label } }) => ({ name, label }));
  }

  sessionKey(cookies: string | undefined): string | undefined {
    const token = readCookie(cookies, this.#names.session);
    return token ? sessionKey(token) : undefined;
  }

  session(cookies: string | undefined): Promise<Session | undefined> {
    const token = readCookie(cookies, this.#names.session);
    return findSession(this.#database, token, new Date(this.#now()), this.#limits);
  }

  hasOtherLinkedUser(session: Session): Promise<boolean> {
    return hasOtherLinkedUser(this.#database, session);
  }

  async signOut(session: Session): Promise<string> {
    await endSession(this.#database, session, new Date(this.#now()));
    return setCookie(this.#names.session, '', 'Strict', 0);
  }

  async begin(body: unknown): Promise<{ redirect: string; cookie: string }> {
    const { provider, code, page } = (body ?? {}) as { provider?: unknown; code?: unknown; page?: unknown };
    const chosen = typeof provider === 'string' ? this.#providers.get(provider) : undefined;
    if (!chosen || (code !== undefined && (typeof code !== 'string' || !code || code.length > 64))) {
      throw new SignInError('bad_request');
    }
    const checks = newChecks();
    let redirect: string;
    try {
      redirect = await chosen.authorize(this.#redirectUri(), checks);
    } catch (cause) {
      if (cause instanceof ProviderUnavailable) throw new SignInError('provider_unavailable', { cause });
      throw cause;
    }
    const link = code ? hashCode(code).toString('hex') : undefined;
    const expires = this.#now() + signInSeconds * 1000;
    const asked = askedPage(page, this.#pages);
    const sealed = this.#cookie.seal({ provider: chosen.settings.name, ...checks, link, page: asked, expires });
    return { redirect, cookie: setCookie(this.#names.signIn, sealed, 'Lax', signInSeconds) };
  }

  async finish(url: string, cookies: string | undefined): Promise<Finished> {
    const pending = this.#cookie.open(readCookie(cookies, this.#names.signIn), this.#now());
    const callback = new URL(url, this.#origin);
    const provider = pending && this.#providers.get(pending.provider);
    const cleared = setCookie(this.#names.signIn, '', 'Lax', 0);
    const failed = (code: string, error?: unknown): Finished => ({
      location: `/signin?error=${code}`,
      cookies: [cleared],
      failure: { code, error },
    });
    if (!pending || !provider || !same(callback.searchParams.get('state'), pending.state)) {
      return failed('signin_failed');
    }
    let identity;
    try {
      identity = await provider.identify(callback, pending);
    } catch (error) {
      return failed(isUnreachable(error) ? 'provider_unavailable' : 'signin_failed', error);
    }
    const visit = { identity, provider: pending.provider, now: new Date(this.#now()), limits: this.#limits };
    let arrival: Arrival;
    try {
      arrival = pending.link
        ? await linkAndSignIn(this.#database, Buffer.from(pending.link, 'hex'), visit)
        : await signIn(this.#database, visit);
    } catch (error) {
      return failed('unavailable', error);
    }
    if ('refused' in arrival) return failed(arrival.refused);
    return { location: pending.page ?? '/', cookies: [cleared, setCookie(this.#names.session, arrival.token, 'Strict')] };
  }

  #redirectUri(): string {
    return new URL('/auth/callback', this.#origin).href;
  }
}

function same(given: string | null, expected: string): boolean {
  const [a, b] = [Buffer.from(given ?? ''), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}
