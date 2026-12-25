import assert from 'node:assert/strict';
import '@angular/compiler';
import { test } from 'node:test';
import { NavigationEnd, NavigationError, NavigationStart } from '@angular/router';
import { from } from 'rxjs';
import { unopened } from './unopened.ts';

test('a screen that did not load is named until another navigation starts', () => {
  const seen: (string | undefined)[] = [];
  const failed = new NavigationError(2, '/settings/chart', new Error('not fetched'));
  const events = [new NavigationEnd(1, '/', '/'), failed, new NavigationStart(3, '/settings/chart')];
  unopened(from(events)).subscribe((url) => seen.push(url));
  assert.deepEqual(seen, [undefined, '/settings/chart', undefined]);
});
