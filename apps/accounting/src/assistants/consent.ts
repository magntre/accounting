import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PoolClient } from 'pg';
import type { AssistantAllow, AssistantAnswer, AssistantRefusal } from '../../../../libs/api/src/routes.ts';
import { checkCode, type Checked } from '../../../../libs/signin/src/authenticator.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import type { Database } from '../database/database.ts';
import { record } from '../users/events.ts';
import { assistantId, held } from './connections.ts';
import type { Assistants } from './endpoints.ts';

export const mostConnections = 5;

export function tickable(ticked: unknown, asked: readonly string[]): string[] | undefined {
  if (!Array.isArray(ticked) || !ticked.length || new Set(ticked).size !== ticked.length) return undefined;
  if (!ticked.every((scope) => asked.includes(scope))) return undefined;
  if (ticked.includes('books.prepare') && !ticked.includes('books.bank')) return undefined;
  return ticked as string[];
}

const count = (database: Database, { tenant, user }: Session, now: Date) =>
  database.withTenant(tenant, async (client) => (await held(client, tenant, now, { user })).length);

async function stillLinked(client: PoolClient, { tenant, user }: Session): Promise<boolean> {
  const kept = await client.query('SELECT 1 FROM users WHERE tenant_id = $1 AND id = $2 AND disabled_at IS NULL FOR SHARE', [tenant, user]);
  if (!kept.rowCount) return false;
  const linked = await client.query('SELECT 1 FROM identities WHERE tenant_id = $1 AND user_id = $2 AND unlinked_at IS NULL', [tenant, user]);
  return Boolean(linked.rowCount);
}

type Recorded = { action: 'assistant_allowed' | 'assistant_cancelled'; assistant: string; scopes: readonly string[] };

function recorded(database: Database, session: Session, { action, assistant, scopes }: Recorded, now: Date): Promise<boolean> {
  const { tenant, user } = session;
  const reason = scopes.map((scope) => scope.replace('books.', '')).sort().join('_');
  return database.withTenant(tenant, async (client) => {
    if (action === 'assistant_allowed' && !(await stillLinked(client, session))) return false;
    const subject = await assistantId(client, tenant, assistant);
    await record(client, { tenant, at: now, by: { user }, action, subject, reason: reason || undefined });
    return true;
  });
}

export type Consent = {
  database: Database;
  access: Pick<Assistants, 'asked' | 'allow' | 'cancel'>;
  request: IncomingMessage;
  response: ServerResponse;
  id: string;
  session: Session;
  now: Date;
};

export type NotAllowed = 'not_found' | 'bad_request' | AssistantRefusal | Exclude<Checked, 'accepted'>;

export async function allowAssistant(
  { database, access, request, response, id, session, now }: Consent,
  keys: Keys,
  { code, ticked }: { code: string; ticked: Partial<AssistantAllow>['ticked'] },
): Promise<AssistantAnswer | { refused: NotAllowed }> {
  const asked = await access.asked(request, response, id);
  if (!asked) return { refused: 'not_found' };
  const scopes = tickable(ticked, asked.scopes);
  if (!scopes) return { refused: 'bad_request' };
  if ((await count(database, session, now)) >= mostConnections) return { refused: 'too_many_connections' };
  const proven = await checkCode(database, keys, session, { code, act: 'assistant' }, now);
  if (proven !== 'accepted') return { refused: proven };
  const account = `${session.tenant}.${session.user}`;
  let shutOut = false;
  const redirect = await access.allow(request, response, id, account, scopes, async () => {
    if ((await count(database, session, now)) > mostConnections) return false;
    shutOut = !(await recorded(database, session, { action: 'assistant_allowed', assistant: asked.client, scopes }, now));
    return !shutOut;
  });
  if (redirect === false) return { refused: shutOut ? 'not_found' : 'too_many_connections' };
  return redirect ? { redirect } : { refused: 'not_found' };
}

export async function cancelAssistant({
  database,
  access,
  request,
  response,
  id,
  session,
  now,
}: Consent): Promise<AssistantAnswer | { refused: 'not_found' }> {
  const asked = await access.asked(request, response, id);
  const redirect = asked && (await access.cancel(request, response, id));
  if (!redirect) return { refused: 'not_found' };
  await recorded(database, session, { action: 'assistant_cancelled', assistant: asked.client, scopes: asked.scopes }, now);
  return { redirect };
}
