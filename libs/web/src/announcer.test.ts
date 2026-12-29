import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Announcer, found } from './announcer.ts';

test('words said at once are read together, and the same words can be said again', (context) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  context.after(() => mock.timers.reset());
  const announcer = new Announcer();

  announcer.say('  Saved.\n ');
  announcer.say('');
  announcer.say('2 invoices');
  assert.equal(announcer.words(), '');
  mock.timers.tick(100);
  assert.equal(announcer.words(), 'Saved. 2 invoices');

  mock.timers.tick(4000);
  announcer.say('Saved.');
  mock.timers.tick(1);
  assert.equal(announcer.words(), '');
  mock.timers.tick(99);
  assert.equal(announcer.words(), 'Saved.');
  mock.timers.tick(1000);
  assert.equal(announcer.words(), 'Saved.');
  mock.timers.tick(4000);
  assert.equal(announcer.words(), '');
});

test('nothing said before a sign-out is read after it', (context) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  context.after(() => mock.timers.reset());
  const announcer = new Announcer();

  announcer.say('Saved.');
  mock.timers.tick(100);
  announcer.say('2 invoices');
  announcer.clear();
  mock.timers.tick(100);
  assert.equal(announcer.words(), '');
});

test('a list with more to show says that the count is not all of it', () => {
  assert.equal(found(1, false, 'invoice', 'invoices'), '1 invoice');
  assert.equal(found(12, false, 'invoice', 'invoices'), '12 invoices');
  assert.equal(found(50, true, 'invoice', 'invoices'), 'The first 50 invoices');
});
