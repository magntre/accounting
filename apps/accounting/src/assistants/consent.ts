import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PoolClient } from 'pg';
import { addedSince, levelsKept, type Addition, type Levels } from '../../../../libs/api/src/assistant-ticks.ts';
import type { AssistantAllow, AssistantAnswer, AssistantRefusal, AssistantScope } from '../../../../libs/api/src/routes.ts';
import { checkCode, type Checked } from '../../../../libs/signin/src/authenticator.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import type { Database } from '../database/database.ts';
import { record } from '../users/events.ts';
import { assistantId, held, keepLevels, type Connection } from './connections.ts';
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

type Kept = { connection: string; levels: Levels };
type Recorded = { action: 'assistant_allowed' | 'assistant_cancelled'; assistant: string; scopes: readonly string[]; keep?: Kept };

function recorded(database: Database, session: Session, { action, assistant, scopes, keep }: Recorded, now: Date): Promise<boolean> {
  const { tenant, user } = session;
  const reason = scopes.map((scope) => scope.replace('books.', '')).sort().join('_');
  return database.withTenant(tenant, async (client) => {
    if (action === 'assistant_allowed' && !(await stillLinked(client, session))) return false;
    if (keep) await keepLevels(client, tenant, keep.connection, keep.levels);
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
  { code, ticked, levels }: { code: string } & Partial<Pick<AssistantAllow, 'ticked' | 'levels'>>,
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
  const redirect = await access.allow(request, response, id, account, scopes, async (connection) => {
    if ((await count(database, session, now)) > mostConnections) return false;
    const keep = { connection, levels: levelsKept(levels, scopes as AssistantScope[]) };
    shutOut = !(await recorded(database, session, { action: 'assistant_allowed', assistant: asked.client, scopes, keep }, now));
    return !shutOut;
  });
  if (redirect === false) return { refused: shutOut ? 'not_found' : 'too_many_connections' };
  return redirect ? { redirect } : { refused: 'not_found' };
}

type More = { database: Database; session: Session; id: string; now: Date; list?: readonly Addition[] };

async function waitingForMore({ database, session: { tenant, user }, id, now, list }: More): Promise<Connection | undefined> {
  const [connection] = await database.withTenant(tenant, (client) => held(client, tenant, now, { user, id }));
  return connection && addedSince(connection.levels, connection.scopes as AssistantScope[], list).length ? connection : undefined;
}

export async function allowMore(
  more: More,
  keys: Keys,
  { code, levels }: { code: string; levels?: unknown },
): Promise<{ refused?: 'not_found' | 'bad_request' | Exclude<Checked, 'accepted'> }> {
  const { database, session, now, list } = more;
  const connection = await waitingForMore(more);
  if (!connection) return { refused: 'not_found' };
  const { id, client: assistant } = connection;
  const scopes = connection.scopes as AssistantScope[];
  const keep = { connection: id, levels: levelsKept(levels, scopes, list, connection.levels) };
  if (addedSince(keep.levels, scopes, list).length === addedSince(connection.levels, scopes, list).length) return { refused: 'bad_request' };
  const proven = await checkCode(database, keys, session, { code, act: 'assistant' }, now);
  if (proven !== 'accepted') return { refused: proven };
  const kept = await recorded(database, session, { action: 'assistant_allowed', assistant, scopes, keep }, now);
  return kept ? {} : { refused: 'not_found' };
}

export async function refuseMore(more: More): Promise<boolean> {
  const connection = await waitingForMore(more);
  if (!connection) return false;
  const { client: assistant, scopes } = connection;
  return recorded(more.database, more.session, { action: 'assistant_cancelled', assistant, scopes }, more.now);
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
