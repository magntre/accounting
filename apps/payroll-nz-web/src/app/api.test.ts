import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from './api.ts';

const answering = (body: object) => new Api(async () => Response.json(body));

test('a session is taken only with a name, permissions and a time zone', async () => {
  const session = { user: { name: 'Sam' }, permissions: ['hours.read'], timeZone: 'Pacific/Auckland' };
  assert.deepEqual(await answering(session).session(), session);
  for (const missing of ['user', 'permissions', 'timeZone']) {
    await assert.rejects(answering({ ...session, [missing]: undefined }).session(), { code: 'bad_answer' });
    await assert.rejects(answering({ ...session, [missing]: 1 }).session(), { code: 'bad_answer' });
  }
});
