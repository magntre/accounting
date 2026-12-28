import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepSending, pause } from './loop.ts';
import type { Sent } from './send.ts';

const answered = (state: Sent['answer']['state']): Sent => ({ run: 'a', payDate: '2027-01-08', answer: { state, reason: '' } });

test('the sender goes on while accounting is away, and says each thing once', async () => {
  const down = () => Promise.reject(new Error('unreachable'));
  const rounds = [down, down, async () => [answered('HELD')], async () => [answered('HELD')], async () => [answered('BOOKED')], down];
  const stopping = new AbortController();
  const said: string[] = [];
  const waits: number[] = [];
  await keepSending(
    {
      round: () => rounds.shift()!(),
      wait: async (milliseconds) => {
        waits.push(milliseconds);
        if (rounds.length) return;
        stopping.abort();
        throw new Error('the wait was cut short');
      },
      say: (line) => said.push(line),
      warn: (line) => said.push(line),
    },
    stopping.signal,
  );
  assert.deepEqual(said, [
    'nothing was sent: unreachable',
    'run a paid 2027-01-08: HELD',
    'run a paid 2027-01-08: BOOKED',
    'nothing was sent: unreachable',
  ]);
  assert.deepEqual(waits, Array(6).fill(pause));
});
