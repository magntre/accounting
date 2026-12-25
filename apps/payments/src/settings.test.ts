import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listenSettings } from './settings.ts';

test('the listener is set up from the settings of this app', () => {
  assert.throws(() => listenSettings({}), /PAYMENTS_PAGE_ORIGIN is not set/);
  assert.throws(
    () => listenSettings({ PAYMENTS_PAGE_ORIGIN: 'https://pages.example.test' }),
    /PAYMENTS_CORE_SECRET_FILE/,
  );
});
