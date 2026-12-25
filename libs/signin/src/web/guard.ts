import type { SignIn } from '../flow.ts';
import type { Session } from '../sessions.ts';
import type { RateLimit } from './limits.ts';

export type Admission =
  | { session: Session }
  | { refused: 'unauthorized' | 'forbidden' }
  | { refused: 'too_many_requests'; wait: number };

export async function admit(
  signIn: Pick<SignIn, 'sessionKey' | 'session'>,
  limit: RateLimit,
  cookie: string | undefined,
  allows: ((role: string) => boolean) | undefined,
): Promise<Admission> {
  const key = allows ? signIn.sessionKey(cookie) : undefined;
  if (!allows || !key) return { refused: 'unauthorized' };
  const wait = limit.take(key);
  if (wait) return { refused: 'too_many_requests', wait };
  const session = await signIn.session(cookie);
  if (!session) return { refused: 'unauthorized' };
  return allows(session.role) ? { session } : { refused: 'forbidden' };
}
