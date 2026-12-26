import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { grantSeconds, pendingSeconds } from '../../../../libs/assistant-access/src/access.ts';
import type { AssistantAllow, AssistantAnswer, AssistantRefusal } from '../../../../libs/api/src/routes.ts';
import { checkCode, type Checked } from '../../../../libs/signin/src/authenticator.ts';
import type { Keys } from '../../../../libs/signin/src/seal.ts';
import type { Session } from '../../../../libs/signin/src/sessions.ts';
import type { Database } from '../database/database.ts';
import { record } from '../users/events.ts';
import type { Assistants } from './endpoints.ts';

export const mostConnections = 5;

export function tickable(ticked: unknown, asked: readonly string[]): string[] | undefined {
  if (!Array.isArray(ticked) || !ticked.length || new Set(ticked).size !== ticked.length) return undefined;
  if (!ticked.every((scope) => asked.includes(scope))) return undefined;
  if (ticked.includes('books.prepare') && !ticked.includes('books.bank')) return undefined;
  return ticked as string[];
}

function connections(database: Database, { tenant, user }: Session, now: Date): Promise<number> {
  const asked = new Date(now.getTime() + (grantSeconds - pendingSeconds) * 1000);
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ held: number }>(
      `SELECT count(DISTINCT grant_sha256)::integer AS held FROM assistant_tokens
       WHERE tenant_id = $1 AND user_id = $2 AND expires_at > $3 AND (kind <> 'Grant' OR expires_at > $4)`,
      [tenant, user, now, asked],
    );
    return rows[0]!.held;
  });
}

type Recorded = { action: 'assistant_allowed' | 'assistant_cancelled'; assistant: string; scopes: readonly string[] };

function recorded(database: Database, { tenant, user }: Session, { action, assistant, scopes }: Recorded, now: Date) {
  const reason = scopes.map((scope) => scope.replace('books.', '')).sort().join('_');
  return database.withTenant(tenant, async (client) => {
    await client.query(
      'INSERT INTO assistant_clients (tenant_id, id, client) VALUES ($1, $2, $3) ON CONFLICT (tenant_id, client) DO NOTHING',
      [tenant, randomUUID(), assistant],
    );
    const { rows } = await client.query<{ id: string }>('SELECT id FROM assistant_clients WHERE tenant_id = $1 AND client = $2', [
      tenant,
      assistant,
    ]);
    await record(client, { tenant, at: now, by: { user }, action, subject: rows[0]!.id, reason: reason || undefined });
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
  if ((await connections(database, session, now)) >= mostConnections) return { refused: 'too_many_connections' };
  const proven = await checkCode(database, keys, session, { code, act: 'assistant' }, now);
  if (proven !== 'accepted') return { refused: proven };
  const account = `${session.tenant}.${session.user}`;
  const redirect = await access.allow(request, response, id, account, scopes, async () => {
    if ((await connections(database, session, now)) > mostConnections) return false;
    await recorded(database, session, { action: 'assistant_allowed', assistant: asked.client, scopes }, now);
    return true;
  });
  if (redirect === false) return { refused: 'too_many_connections' };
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
