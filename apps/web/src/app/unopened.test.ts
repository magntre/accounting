import assert from 'node:assert/strict';
import '@angular/compiler';
import { test } from 'node:test';
import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, type Event } from '@angular/router';
import { from, Subject } from 'rxjs';
import { opening, slowAfter, unopened } from './unopened.ts';

test('a screen that did not load is named until another navigation starts', () => {
  const seen: (string | undefined)[] = [];
  const failed = new NavigationError(2, '/settings/chart', new Error('not fetched'));
  const events = [new NavigationEnd(1, '/', '/'), failed, new NavigationStart(3, '/settings/chart')];
  unopened(from(events)).subscribe((url) => seen.push(url));
  assert.deepEqual(seen, [undefined, '/settings/chart', undefined]);
});

test('a screen still on its way is told apart from one that came at once, until it ends in any way', (context) => {
  context.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const events = new Subject<Event>();
  const seen: boolean[] = [];
  opening(events).subscribe((slow) => seen.push(slow));
  events.next(new NavigationStart(1, '/settings/chart'));
  events.next(new NavigationEnd(1, '/settings/chart', '/settings/chart'));
  context.mock.timers.tick(slowAfter);
  assert.deepEqual(seen, [false]);
  const endings = [new NavigationEnd(2, '/', '/'), new NavigationCancel(2, '/', ''), new NavigationError(2, '/', new Error('not fetched'))];
  for (const ending of endings) {
    events.next(new NavigationStart(2, '/'));
    context.mock.timers.tick(slowAfter - 1);
    assert.equal(seen.at(-1), false);
    context.mock.timers.tick(1);
    assert.equal(seen.at(-1), true);
    events.next(ending);
    assert.equal(seen.at(-1), false);
  }
});
