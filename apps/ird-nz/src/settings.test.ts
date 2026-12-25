import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listenSettings } from './settings.ts';

test('the listener is set up from the settings of this app', () => {
  assert.throws(() => listenSettings({}), /IRD_NZ_PAGE_ORIGIN is not set/);
  assert.throws(
    () => listenSettings({ IRD_NZ_PAGE_ORIGIN: 'https://pages.example.test' }),
    /IRD_NZ_CORE_SECRET_FILE/,
  );
});
