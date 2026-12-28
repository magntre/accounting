import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reversalDay } from './void.ts';

test('the void panel is told the first open day only when a booked document can be voided on a closed date', () => {
  const document = { actions: ['void'], booking: { state: 'booked' }, date: '2026-03-10' };
  const late = { lockedThrough: '2026-03-31' };
  assert.equal(reversalDay(document, late), '2026-04-01');
  assert.equal(reversalDay(document, {}), undefined);
  assert.equal(reversalDay({ ...document, bookedOn: '2026-04-02' }, late), undefined);
  assert.equal(reversalDay({ ...document, actions: [] }, late), undefined);
  assert.equal(reversalDay({ ...document, booking: { state: 'refused' } }, late), undefined);
  assert.equal(reversalDay({ ...document, voided: {} }, late), undefined);
});
