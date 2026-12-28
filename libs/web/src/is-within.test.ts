import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isWithin } from './is-within.ts';

test('a link marks its own page and the pages under it', () => {
  for (const url of ['/sales/invoices', '/sales/invoices/new', '/sales/invoices?show=drafts', '/sales/invoices#top']) assert.equal(isWithin(url, '/sales/invoices'), true, url);
  for (const url of ['/sales/invoices-held', '/sales', '/purchases/bills', '/']) assert.equal(isWithin(url, '/sales/invoices'), false, url);
});
