import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api, ApiError } from '../api.ts';
import { RatesStore } from './rates-state.ts';
import { added, bigChange, notAdded, written } from './rates-texts.ts';

const entry = { currency: 'USD', date: '2026-07-01', quote: 'home_per_foreign', rate: '1.62', source: 'the bank, "daily"' } as const;
const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
const refusal = (code: string) => answer({ error: { code: 'refused', message: 'refused', requestId: 'r', details: [{ code }] } }, 400);

function server(imports: Response[]) {
  const sent: [string, string][] = [];
  const api = new Api(async (path, init) => {
    if (init.method === 'POST') {
      sent.push([path, await (init.body as Blob).text()]);
      return imports.shift()!;
    }
    const older = path.includes('before=');
    return answer({ rates: [{ ...entry, date: older ? '2026-06-01' : '2026-07-01' }], next: older ? null : '2026-07-01' });
  });
  return { sent, store: new RatesStore(api) };
}

const days = (store: RatesStore) => {
  const shown = store.shown();
  return shown.kind === 'ready' ? shown.rates.map(({ date }) => date) : shown.kind;
};

test('a rate is added as a file of one row, and a big change only when confirmed', async () => {
  const { sent, store } = server([refusal('rate_change'), answer({ added: 1, corrected: 0, replaces: [], unchanged: 0 })]);
  await store.choose('USD');

  assert.equal(await store.add(entry), false);
  assert.match(store.problem(), /big change/);
  assert.deepEqual(store.anyway(), entry);
  assert.equal(await store.add(store.anyway()!, true), true);

  assert.equal(store.anyway(), null);
  assert.equal(store.said(), 'Added.');
  assert.deepEqual(sent.map(([path]) => path), ['/api/rates/import', '/api/rates/import?confirm=true']);
  assert.equal(sent[0]![1], 'date,currency,quote,rate,source\n"2026-07-01","USD","home_per_foreign","1.62","the bank, ""daily"""\n');
});

test('older rates follow the newer ones, and an unfinished rate is not sent', async () => {
  const { sent, store } = server([]);
  await store.choose('USD');
  await store.older();
  assert.deepEqual(days(store), ['2026-07-01', '2026-06-01']);

  assert.equal(await store.add({ ...entry, source: '' }), false);
  assert.match(store.problem(), /where the rate is from/);
  assert.equal(await store.add({ ...entry, date: '' }), false);
  assert.match(store.problem(), /day/);
  assert.equal(await store.add({ ...entry, rate: '' }), false);
  assert.match(store.problem(), /above zero/);
  assert.deepEqual(sent, []);
});

test('rates and refusals are said in plain words', () => {
  assert.equal(written(entry, 'NZD'), '1 USD = 1.62 NZD');
  assert.equal(written({ ...entry, quote: 'foreign_per_home' }, 'NZD'), '1 NZD = 1.62 USD');
  assert.equal(added({ added: 0, corrected: 0 }), 'That rate was already there.');
  assert.match(added({ added: 1, corrected: 1 }), /replaces/);
  assert.match(notAdded(new ApiError(400, 'refused', 'r', [{ code: 'bad_rate' }])), /above zero/);
  assert.match(notAdded(new ApiError(400, 'refused', 'r', [{ code: 'rate_range' }])), /which way round/);
  assert.match(notAdded(new ApiError(0, 'unreachable', '')), /not added twice/);
  assert.equal(bigChange(new ApiError(400, 'refused', 'r', [{ code: 'rate_change' }, { code: 'bad_source' }])), false);
});

test('older rates that come after another currency was chosen are not shown under it', async () => {
  const waiting: ((response: Response) => void)[] = [];
  const api = new Api((path) =>
    path.includes('before=')
      ? new Promise((resolve) => waiting.push(resolve))
      : Promise.resolve(answer({ rates: [entry], next: '2026-07-01' })),
  );
  const store = new RatesStore(api);
  await store.choose('USD');
  const older = store.older();
  await store.choose('EUR');
  waiting[0]!(answer({ rates: [{ ...entry, date: '2026-06-01' }], next: null }));
  await older;

  assert.deepEqual(days(store), ['2026-07-01']);
});

test('older rates that could not be read are said, and the newer ones stay', async () => {
  const api = new Api(async (path) => (path.includes('before=') ? refusal('nothing') : answer({ rates: [entry], next: '2026-07-01' })));
  const store = new RatesStore(api);
  await store.choose('USD');
  await store.older();

  assert.equal(store.olderFailed(), true);
  assert.deepEqual(days(store), ['2026-07-01']);
});

test('a rate whose answer was lost is said as added only when it appears on the list', async () => {
  for (const [held, later, said] of [[[], ['1.620000'], true], [['1.62'], ['1.62'], false], [[], ['1.63'], false]] as const) {
    let sent = false;
    const store = new RatesStore(
      new Api(async (path, init) => {
        if (init.method !== 'POST') return answer({ rates: (sent ? later : held).map((rate) => ({ ...entry, rate })), next: null });
        sent = true;
        return answer({ error: { code: 'internal' } }, 500);
      }),
    );
    await store.load();
    assert.equal(await store.add(entry), said);
    assert.equal(store.problem() === '', said);
  }
});

test('a correction whose answer was lost is said as replacing the rate', async () => {
  let sent = false;
  const store = new RatesStore(
    new Api(async (path, init) => {
      if (init.method !== 'POST') return answer({ rates: [{ ...entry, rate: sent ? entry.rate : '1.5' }], next: null });
      sent = true;
      return answer({ error: { code: 'internal' } }, 500);
    }),
  );
  await store.load();
  assert.equal(await store.add(entry, true), true);
  assert.match(store.said(), /replaces/);
});
