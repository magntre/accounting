import assert from 'node:assert/strict';
import test from 'node:test';
import type { Delivered } from './deliver.ts';
import { hourly, keepDelivering, pause } from './run.ts';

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

test('after ten minutes of being stuck it is tried every ten, until something moves again', async () => {
  const stuck = [posting('pending', 'no grant')];
  const moved = [posting('booked'), ...stuck];
  const minutes = (count: number) => Array<number>(count).fill(pause.stuck);

  const long = await rounds(...Array(12).fill(stuck), moved, stuck);
  assert.deepEqual(long.waited, [...minutes(10), pause.long, pause.long, pause.stuck, pause.stuck]);
  assert.deepEqual(long.warned, ['acc:opening/1 stays pending: no grant']);

  const emptied = await rounds(...Array(11).fill(stuck), [], stuck);
  assert.deepEqual(emptied.waited, [...minutes(10), pause.long, pause.idle, pause.stuck]);
});

test('a stopped delivery sends nothing', async () => {
  const round = () => Promise.reject(new Error('must not send'));
  const unused = () => assert.fail('must not be called');
  await keepDelivering({ round, wait: unused, settled: unused, warn: unused }, AbortSignal.abort());
});

test('what runs beside the delivery runs at once and then once an hour, and its failure is only said', async () => {
  let clock = 5;
  let runs = 0;
  const warned: string[] = [];
  const work = async () => {
    if (++runs === 2) throw new Error('unreachable');
  };
  const due = hourly(work, () => clock, (line) => warned.push(line));
  for (const [at, expected] of [[5, 1], [3_600_004, 1], [3_600_005, 2], [3_600_006, 2], [7_200_005, 3]] as const) {
    clock = at;
    await due();
    assert.equal(runs, expected, `at ${at}`);
  }
  assert.deepEqual(warned, ['repeating bills were not drafted: unreachable']);
});
