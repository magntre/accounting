import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { fileRows } from '../bank/file-columns.ts';
import { firstChoice, mostRates, ourFile, readRates, rowReason, unfinished } from './rate-file.ts';
import { RateLoadStore } from './rate-load-state.ts';
import { loaded, loadLabel, notLoaded, wouldLoad } from './rates-texts.ts';

const rows = (text: string) => fileRows(new TextEncoder().encode(text))!;
const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

test('a file with its own headings is read by the chosen columns, and needs a way round and a source', async () => {
  const theirs = rows('Rates\nRate date,Ccy,Mid rate\n3/04/26,usd,1.6234\n\n14/04/26,EUR,1.91\n');
  const choice = firstChoice(theirs);
  assert.deepEqual([choice.date, choice.currency, choice.rate, choice.format], ['Rate date', 'Ccy', 'Mid rate', 'DD/MM/YYYY']);
  assert.equal(unfinished(theirs, choice), 'Say which way round the rates are written.');
  assert.equal(unfinished(theirs, { ...choice, way: 'home_per_foreign' }), 'Say where the rates are from.');
  const done = { ...choice, way: 'home_per_foreign' as const, source: ' the bank ' };
  assert.equal(unfinished(theirs, done), null);
  const read = readRates(theirs, done);
  assert.equal(
    await ourFile(read).text(),
    'date,currency,quote,rate,source\n"2026-04-03","USD","home_per_foreign","1.6234","the bank"\n"2026-04-14","EUR","home_per_foreign","1.91","the bank"\n',
  );
  assert.equal(rowReason({ code: 'repeated_rate', row: 3 }, read), 'Row 5: the file has this currency and date twice.');
  assert.equal(unfinished(theirs, { ...done, rate: 'Ccy' }), 'Choose a column of its own for the date, the currency and the rate.');
});

test('a file in our headings keeps its own quote and source', () => {
  const ours = rows('date,currency,quote,rate,source\n2026-04-03,USD,foreign_per_home,0.6,a\n');
  const choice = firstChoice(ours);
  assert.equal(unfinished(ours, choice), null);
  assert.deepEqual(readRates(ours, choice), [{ row: 2, date: '2026-04-03', currency: 'USD', quote: 'foreign_per_home', rate: '0.6', source: 'a' }]);
});

test('a file with no rates, too many or too much to send is refused before it goes', () => {
  const file = (count: number, source = 'a') => rows(`date,currency,quote,rate,source\n${`2026-04-03,USD,home_per_foreign,1.6,${source}\n`.repeat(count)}`);
  const said = (count: number, source?: string) => unfinished(file(count, source), firstChoice(file(count, source)));
  assert.equal(said(0), 'There are no rates under that row.');
  assert.equal(said(mostRates), null);
  assert.match(said(mostRates + 1)!, /^That is 2001 rates/);
  assert.match(said(mostRates, 'a'.repeat(150))!, /^That is more than one load holds/);
});

test('a file is checked before it is loaded, and a big step only goes on when said to be right', async () => {
  const counts = { added: 2, corrected: 1, replaces: [], unchanged: 3 };
  const answers = [answer({ error: { code: 'refused', message: 'refused', details: [{ code: 'rate_change', row: 2 }] } }, 400), answer(counts), answer(counts)];
  const sent: string[] = [];
  const store = new RateLoadStore(new Api(async (path) => {
    sent.push(path);
    return answers.shift()!;
  }));
  const file = new Blob(['x']);

  await store.load();
  await store.check(file);
  const held = store.state();
  assert.equal(held.kind === 'failed' && notLoaded(held.step, held.error), 'Some rates are a big step from the one before. Check these rows.');
  await store.check(file, true);
  await store.load();

  assert.deepEqual(sent, ['/api/rates/import?dryRun=true', '/api/rates/import?dryRun=true&confirm=true', '/api/rates/import?confirm=true']);
  assert.equal(store.state().kind, 'loaded');
  assert.equal(wouldLoad(counts), '2 rates to load, 1 of them replaces a rate that day already has. 3 are already there. Nothing is loaded yet.');
  assert.equal(loadLabel(counts), 'Load 2 rates, replacing 1');
  assert.match(loaded(counts), /^Loaded 2 rates\. 1 replaced/);
});

test('an answer to a forgotten check is dropped, and a load that fails and a check that answers wrongly are told apart', async () => {
  const counts = { added: 1, corrected: 0, replaces: [], unchanged: 0 };
  const answers = [answer(counts), answer(counts), answer({ error: { code: 'unavailable', message: 'unavailable' } }, 503), answer({ added: 1, corrected: 0, unchanged: 0 })];
  const store = new RateLoadStore(new Api(async () => answers.shift()!));
  const file = new Blob(['x']);

  const old = store.check(file);
  store.forget();
  await old;
  assert.equal(store.state().kind, 'idle');

  await store.check(file);
  await store.load();
  const failed = store.state();
  assert.equal(failed.kind === 'failed' && failed.step, 'load');
  assert.equal(failed.kind === 'failed' && notLoaded(failed.step, failed.error), 'The rates may not have been loaded. Check the file again: the same rate is not added twice.');

  await store.check(file);
  const unread = store.state();
  assert.equal(unread.kind === 'failed' && unread.step, 'check');
});
