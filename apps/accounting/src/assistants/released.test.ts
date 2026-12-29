import assert from 'node:assert/strict';
import { test } from 'node:test';
import { additions, addedSince, levelNow, levelsKept, tickScopes, type Addition } from '../../../../libs/api/src/assistant-ticks.ts';
import type { AssistantScope } from '../../../../libs/api/src/routes.ts';
import { writtenByOthers, type ToolName } from './marks.ts';
import { released, releasedView } from './released.ts';

const now = (list: readonly Addition[]) => Object.fromEntries(tickScopes.map((tick) => [tick, levelNow(tick, list)])) as Record<AssistantScope, number>;
const first = now([]);

test('nothing is added to a released tick without a level of its own', () => {
  if (released === null) return assert.deepEqual(additions, [], 'Until 0.1 everything is level 1: change the tick itself.');
  assert.deepEqual(
    releasedView(released.levels, additions),
    released,
    'What a released tick gives has changed. Add an entry to additions in libs/api/src/assistant-ticks.ts naming the new tool or fields, so that connections already allowed are asked. If something was only taken away, write released.ts again.',
  );
});

test('a tool or field passes a released list only with a level of its own', () => {
  const later: Addition[] = [
    { tick: 'books.prepare', words: 'conversions', tools: ['prepare_conversion'] },
    { tick: 'books.bank', words: 'notes', fields: { account_lines: ['lines[].note'] } },
  ];
  const before = releasedView(first, later);
  assert.equal(before.tools.prepare_conversion, undefined);
  assert.notDeepEqual(releasedView(first, []), before);
  assert.notEqual(releasedView(first, []).tools.account_lines, before.tools.account_lines);
  assert.deepEqual(releasedView(now(later), later).tools, releasedView(first, []).tools);
  assert.notDeepEqual(releasedView(now(later), later).ticks, before.ticks);
});

test('a level is kept only as a whole number that was shown, and never goes down', () => {
  const list: Addition[] = [{ tick: 'books.bank', words: 'notes' }];
  for (const sent of [0, -1, 1.5, '2', null]) {
    assert.deepEqual(levelsKept({ 'books.bank': sent }, ['books.bank'], list), { 'books.bank': 1 });
  }
  assert.deepEqual(levelsKept(undefined, ['books.bank'], list, { 'books.bank': 2 }), { 'books.bank': 2 });
  assert.deepEqual(levelsKept({ 'books.reports': 9, 'books.bank': 9 }, ['books.bank'], list), { 'books.bank': 2 });
  assert.deepEqual(addedSince({ 'books.bank': 0 }, ['books.bank'], list), list);
});

test('a field an addition names is one a tool answers with', () => {
  const unknown = additions.flatMap((each) =>
    Object.entries(each.fields ?? {}).flatMap(([tool, fields]) => fields.filter((field) => !writtenByOthers(tool as ToolName, 'theirs', 'named', 'ours').includes(field))),
  );
  assert.deepEqual(unknown, []);
});
