import { timingSafeEqual } from 'node:crypto';
import type { Database } from '../../database/src/database.ts';
import type { Clock } from './clock.ts';
import { hashCode } from './code.ts';
import { confirmByProvider, type Apply, type Asked, type Confirmation } from './confirm.ts';
import { linkAndSignIn, signIn, type Arrival, type Linked } from './arrive.ts';
import { readCookie, sealer, setCookie, signInSeconds, type CookieNames, type Pending } from './cookies.ts';
import { askedPage } from './pages.ts';
import { isUnreachable, newChecks, Provider, ProviderUnavailable, type Fetch, type Identity } from './provider.ts';
import { endSession, findSession, sessionKey, type Session } from './sessions.ts';
import type { ProviderSettings, SessionLimits } from './settings.ts';
import { hasOtherLinkedUser } from './users.ts';

export type SignInSettings = {
  origin: URL;
  providers: ProviderSettings[];
  sessions: SessionLimits;
  cookies: CookieNames;
  pages?: readonly string[];
  confirmed?: Apply;
  linked?: Linked;
};

export class SignInError extends Error {
  readonly code: 'bad_request' | 'provider_unavailable';

  constructor(code: SignInError['code'], options?: ErrorOptions) {
    super(code, options);
    this.code = code;
  }
}

export type Finished = {
  location: string;
  cookies: string[];
  confirmed?: Confirmation;
  failure?: { code: string; error?: unknown };
};

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class SignIn {
  #database: Database;
  #origin: URL;
  #limits: SessionLimits;
  #now: Clock;
  #providers: Map<string, Provider>;
  #names: CookieNames;
  #cookie: ReturnType<typeof sealer>;
  #pages: readonly string[];
  #confirmed?: Apply;
  #linked?: Linked;

  constructor(database: Database, settings: SignInSettings, now: Clock, fetch?: Fetch) {
    const { origin, providers, sessions, cookies, pages = [], confirmed, linked } = settings;
    this.#database = database;
    this.#origin = origin;
    this.#limits = sessions;
    this.#now = now;
    this.#names = cookies;
    this.#pages = pages;
    this.#confirmed = confirmed;
    this.#linked = linked;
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
    const link = code ? hashCode(code).toString('hex') : undefined;
    return this.#leave(chosen, { link, page: askedPage(page, this.#pages) });
  }

  async confirmAtProvider(session: Session, body: unknown): Promise<{ redirect: string; cookie: string }> {
    const { provider, change, page } = (body ?? {}) as { provider?: unknown; change?: unknown; page?: unknown };
    const chosen = typeof provider === 'string' ? this.#providers.get(provider) : undefined;
    if (!chosen || !this.#confirmed || typeof change !== 'string' || !uuid.test(change)) {
      throw new SignInError('bad_request');
    }
    const { tenant, user, token } = session;
    const confirm: Asked = { change, tenant, user, session: token.toString('hex'), asked: this.#now() };
    return this.#leave(chosen, { confirm, page: askedPage(page, this.#pages) });
  }

  async #leave(chosen: Provider, kept: Pick<Pending, 'link' | 'page' | 'confirm'>): Promise<{ redirect: string; cookie: string }> {
    const checks = newChecks();
    let redirect: string;
    try {
      redirect = await chosen.authorize(this.#redirectUri(), checks, Boolean(kept.confirm));
    } catch (cause) {
      if (cause instanceof ProviderUnavailable) throw new SignInError('provider_unavailable', { cause });
      throw cause;
    }
    const expires = this.#now() + signInSeconds * 1000;
    const sealed = this.#cookie.seal({ provider: chosen.settings.name, ...checks, ...kept, expires });
    return { redirect, cookie: setCookie(this.#names.signIn, sealed, 'Lax', signInSeconds) };
  }

  async finish(url: string, cookies: string | undefined): Promise<Finished> {
    const pending = this.#cookie.open(readCookie(cookies, this.#names.signIn), this.#now());
    const callback = new URL(url, this.#origin);
    const provider = pending && this.#providers.get(pending.provider);
    const cleared = setCookie(this.#names.signIn, '', 'Lax', 0);
    const failed = (code: string, error?: unknown): Finished => ({
      location: `${pending?.confirm ? (pending.page ?? '/') : '/signin'}?error=${code}`,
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
    if (pending.confirm) return this.#confirm(pending, identity, cleared, failed);
    const visit = { identity, provider: pending.provider, now: new Date(this.#now()), limits: this.#limits };
    let arrival: Arrival;
    try {
      arrival = pending.link
        ? await linkAndSignIn(this.#database, Buffer.from(pending.link, 'hex'), visit, this.#linked)
        : await signIn(this.#database, visit);
    } catch (error) {
      return failed('unavailable', error);
    }
    if ('refused' in arrival) return failed(arrival.refused);
    return { location: pending.page ?? '/', cookies: [cleared, setCookie(this.#names.session, arrival.token, 'Strict')] };
  }

  async #confirm(
    { confirm, page = '/' }: Pending,
    identity: Identity,
    cleared: string,
    failed: (code: string, error?: unknown) => Finished,
  ): Promise<Finished> {
    try {
      const outcome = await confirmByProvider(this.#database, confirm!, identity, new Date(this.#now()), this.#confirmed!);
      if ('unconfirmed' in outcome) return failed(outcome.unconfirmed);
      return { location: page, cookies: [cleared], confirmed: outcome.confirmed };
    } catch (error) {
      return failed('unavailable', error);
    }
  }

  #redirectUri(): string {
    return new URL('/auth/callback', this.#origin).href;
  }
}

function same(given: string | null, expected: string): boolean {
  const [a, b] = [Buffer.from(given ?? ''), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}
