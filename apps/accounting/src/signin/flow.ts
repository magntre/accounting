import { timingSafeEqual } from 'node:crypto';
import type { Database } from '../database/database.ts';
import { hashCode } from '../users/code.ts';
import { ApiError } from '../web/errors.ts';
import type { Clock } from '../web/limits.ts';
import { linkAndSignIn, signIn, type Arrival } from './arrive.ts';
import { readCookie, sealer, sessionCookie, setCookie, signInCookie, signInSeconds } from './cookies.ts';
import { isUnreachable, newChecks, Provider, ProviderUnavailable, type Fetch } from './provider.ts';
import { endSession, findSession, sessionKey, type Session } from './sessions.ts';
import type { ProviderSettings, SessionLimits } from './settings.ts';

export type SignInSettings = { origin: URL; providers: ProviderSettings[]; sessions: SessionLimits };

export type Finished = { location: string; cookies: string[]; failure?: { code: string; error?: unknown } };

export class SignIn {
  #database: Database;
  #origin: URL;
  #limits: SessionLimits;
  #now: Clock;
  #providers: Map<string, Provider>;
  #cookie = sealer();

  constructor(database: Database, { origin, providers, sessions }: SignInSettings, now: Clock, fetch?: Fetch) {
    this.#database = database;
    this.#origin = origin;
    this.#limits = sessions;
    this.#now = now;
    this.#providers = new Map(providers.map((settings) => [settings.name, new Provider(settings, now, fetch)]));
  }

  providers(): { name: string; label: string }[] {
    return [...this.#providers.values()].map(({ settings: { name, label } }) => ({ name, label }));
  }

  sessionKey(cookies: string | undefined): string | undefined {
    const token = readCookie(cookies, sessionCookie);
    return token ? sessionKey(token) : undefined;
  }

  session(cookies: string | undefined): Promise<Session | undefined> {
    const token = readCookie(cookies, sessionCookie);
    return findSession(this.#database, token, new Date(this.#now()), this.#limits);
  }

  async signOut(session: Session): Promise<string> {
    await endSession(this.#database, session, new Date(this.#now()));
    return setCookie(sessionCookie, '', 'Strict', 0);
  }

  async begin(body: unknown): Promise<{ redirect: string; cookie: string }> {
    const { provider, code } = (body ?? {}) as { provider?: unknown; code?: unknown };
    const chosen = typeof provider === 'string' ? this.#providers.get(provider) : undefined;
    if (!chosen || (code !== undefined && (typeof code !== 'string' || !code || code.length > 64))) {
      throw new ApiError('bad_request');
    }
    const checks = newChecks();
    let redirect: string;
    try {
      redirect = await chosen.authorize(this.#redirectUri(), checks);
    } catch (cause) {
      if (cause instanceof ProviderUnavailable) throw new ApiError('provider_unavailable', { cause });
      throw cause;
    }
    const link = code ? hashCode(code).toString('hex') : undefined;
    const expires = this.#now() + signInSeconds * 1000;
    const sealed = this.#cookie.seal({ provider: chosen.settings.name, ...checks, link, expires });
    return { redirect, cookie: setCookie(signInCookie, sealed, 'Lax', signInSeconds) };
  }

  async finish(url: string, cookies: string | undefined): Promise<Finished> {
    const pending = this.#cookie.open(readCookie(cookies, signInCookie), this.#now());
    const callback = new URL(url, this.#origin);
    const provider = pending && this.#providers.get(pending.provider);
    const cleared = setCookie(signInCookie, '', 'Lax', 0);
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
    return { location: '/', cookies: [cleared, setCookie(sessionCookie, arrival.token, 'Strict')] };
  }

  #redirectUri(): string {
    return new URL('/auth/callback', this.#origin).href;
  }
}

function same(given: string | null, expected: string): boolean {
  const [a, b] = [Buffer.from(given ?? ''), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}
