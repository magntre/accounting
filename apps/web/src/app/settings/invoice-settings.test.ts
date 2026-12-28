import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type Api } from '../api.ts';
import { InvoiceSettingsStore, settingsProblem, typedSettings } from './invoice-settings-state.ts';

const stored = { addressLines: ['12 Sample Street', 'Exampleton'], email: '', phone: '', website: '', prefix: 'INV-', dueDays: 14 };
const text = { address: ' 12 Sample Street \n\nExampleton', email: '', phone: '', website: '', prefix: 'INV-', dueDays: ' 20' };

test('what is typed is sent as lines and a number of days', () => {
  assert.deepEqual(typedSettings(text), { ...stored, dueDays: 20 });
  assert.match(typedSettings({ ...text, address: 'a\nb\nc\nd\ne\nf\ng' }) as string, /6 lines/);
  assert.equal((typedSettings({ ...text, address: 'a\nb\nc\nd\ne\nf' }) as { addressLines: string[] }).addressLines.length, 6);
  for (const dueDays of [0, 365]) assert.deepEqual(typedSettings({ ...text, dueDays: String(dueDays) }), { ...stored, dueDays });
  for (const dueDays of ['', '-1', '1.5', '366', 'soon']) assert.match(typedSettings({ ...text, dueDays }) as string, /0 to 365/, dueDays);
});

test('a refusal is said by its field, and a lost answer may be sent again', () => {
  assert.match(settingsProblem(new ApiError(400, 'refused', '', [{ code: 'prefix' }])), /without spaces/);
  assert.match(settingsProblem(new ApiError(403, 'forbidden', '')), /not allowed/);
  assert.match(settingsProblem(new ApiError(0, 'unanswered', '')), /Press Save again/);
});

test('saved settings show as stored, and a failed save keeps what was typed', async () => {
  const sent: unknown[] = [];
  const api = {
    get: async () => stored,
    post: async (_path: string, body: unknown) => {
      sent.push(body);
      return { ...(body as typeof stored), phone: '00 000 0001' };
    },
  } as unknown as Api;
  const store = new InvoiceSettingsStore(api);
  assert.equal(store.changed(), false);
  await store.load();
  assert.equal(store.changed(), false);
  store.write({ phone: '00 000 0000' });
  assert.equal(store.changed(), true);
  await store.save();
  assert.equal(store.changed(), false);
  assert.deepEqual(sent, [{ ...stored, phone: '00 000 0000' }]);
  assert.equal(store.saving().kind, 'saved');
  const shown = store.shown();
  assert.equal(shown.kind === 'ready' && shown.text.phone, '00 000 0001');
  api.post = async () => {
    throw new ApiError(0, 'unanswered', '');
  };
  store.write({ website: 'example.com' });
  await store.save();
  const now = store.shown();
  assert.equal(now.kind === 'ready' && now.text.website, 'example.com');
  assert.equal(store.saving().kind, 'failed');
  assert.equal(store.changed(), true);
});

test('what is plainly no email address is said before anything is sent', () => {
  assert.equal(typedSettings({ ...text, email: 'not an address' }), 'This does not look like an email address.');
  assert.equal((typedSettings({ ...text, email: ' a@b ' }) as { email: string }).email, ' a@b ');
  assert.equal(settingsProblem(new ApiError(422, 'refused', '', [{ code: 'email_form' }])), 'This does not look like an email address.');
});
