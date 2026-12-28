import assert from 'node:assert/strict';
import test from 'node:test';
import { journalId, uuidV5 } from './id.ts';

const tenant = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const week = { frequency: 'weekly', from: '2027-03-01', to: '2027-03-07' };

test('a version 5 UUID is made as the standard says', () => {
  assert.equal(uuidV5(tenant, 'www.example.com'), '2ed6657d-e927-568b-95e1-2665a8aea6a2');
});

test('a journal id follows from the tenant, the schedule, the period and the number', () => {
  const first = journalId(tenant, week, 1);
  assert.equal(first, 'cd088162-8e8f-57af-8b2c-0bceadee8e0d', 'another id would book a run that is calculated again twice');
  assert.equal(journalId(tenant, { ...week }, 1), first);
  const others = [
    journalId('6ba7b811-9dad-11d1-80b4-00c04fd430c8', week, 1),
    journalId(tenant, { ...week, frequency: 'fortnightly' }, 1),
    journalId(tenant, { ...week, from: '2027-02-28' }, 1),
    journalId(tenant, { ...week, to: '2027-03-14' }, 1),
    journalId(tenant, week, 2),
  ];
  assert.equal(new Set([first, ...others]).size, 6);
});
