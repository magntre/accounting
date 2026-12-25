import assert from 'node:assert/strict';
import test from 'node:test';
import type { Delivered } from './deliver.ts';
import { keepDelivering, pause } from './run.ts';

const posting = (state: Delivered['state'], why?: string) => ({ key: 'acc:opening/1', state, why }) as Delivered;

async function rounds(...answers: (Delivered[] | Error)[]) {
  const stopping = new AbortController();
  const waited: number[] = [];
  const warned: string[] = [];
  const settled: string[] = [];
  await keepDelivering(
    {
      round: async () => {
        const answer = answers.shift()!;
        if (answer instanceof Error) throw answer;
        return answer;
      },
      wait: async (milliseconds) => {
        waited.push(milliseconds);
        if (answers.length) return;
        stopping.abort();
        throw new Error('aborted');
      },
      settled: ({ state }) => settled.push(state),
      warn: (line) => warned.push(line),
    },
    stopping.signal,
  );
  return { waited, warned, settled };
}

test('what is settled is told, and the outbox is looked at again shortly', async () => {
  assert.deepEqual(await rounds([posting('booked'), posting('refused')], []), {
    waited: [pause.idle, pause.idle],
    warned: [],
    settled: ['booked', 'refused'],
  });
});

test('a delivery that cannot go on is tried less often, and said once until it changes', async () => {
  const stuck = [posting('pending', 'no grant')];
  const down = new Error('unreachable');

  const { waited, warned } = await rounds(stuck, stuck, down, down, [], stuck);

  assert.deepEqual(waited, [pause.stuck, pause.stuck, pause.stuck, pause.stuck, pause.idle, pause.stuck]);
  assert.deepEqual(warned, [
    'acc:opening/1 stays pending: no grant',
    'nothing was sent: unreachable',
    'acc:opening/1 stays pending: no grant',
  ]);
});

test('a stopped delivery sends nothing', async () => {
  const round = () => Promise.reject(new Error('must not send'));
  const unused = () => assert.fail('must not be called');
  await keepDelivering({ round, wait: unused, settled: unused, warn: unused }, AbortSignal.abort());
});
