import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedPage } from './pages.ts';

const pages = ['/people', '/people/:ref', '/:area/settings'];

test('only a path of a known page of the app is one to return to', () => {
  for (const page of ['/people', '/people/ab_1-C', '/pay/settings']) assert.equal(askedPage(page, pages), page);
  const others = [
    '', '/', 'people', '/People', '/people/', '/people/a/b', '/people/..', '/people/%2e', '/people/a?x=1',
    '/people/a#x', '//people', '//elsewhere.test', '//settings', 'https://elsewhere.test/people', '/\\elsewhere.test',
    '/people/a\n', `/people/${'a'.repeat(200)}`, ['/people'], undefined,
  ];
  for (const other of others) assert.equal(askedPage(other, pages), undefined, String(other));
  assert.equal(askedPage('/people', []), undefined);
});
