import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Api } from '../api.ts';
import { taking, UploadStore, type UploadState } from './upload-state.ts';
import { preview as seen, problem, rowProblem, takenWords } from './upload-texts.ts';

const accounts = ['one', 'two'].map((id) => ({ id, label: id, currency: 'NZD', decimals: 2 }));
const line = (row: number, verdict: string, chosen = verdict === 'new') => ({ row, date: '2026-02-03', amount: { amount: '-100', currency: 'NZD' }, description: `row ${row}`, verdict, chosen });
const preview = { lines: [line(2, 'new'), line(3, 'known'), line(4, 'possible'), line(5, 'stored')], zero: 1, early: 2, upload: null };

function store(answer: (path: string) => { status?: number; body: unknown }) {
  const paths: string[] = [];
  const api = new Api(async (path) => {
    paths.push(path);
    const { status = 200, body } = path === '/api/bank/accounts' ? { body: { accounts } } : answer(path);
    return new Response(JSON.stringify(body), { status });
  });
  return { paths, uploads: new UploadStore(api) };
}

const file = new Blob(['date,amount']);
type Checked = Extract<UploadState, { kind: 'checked' }>;

test('a file is checked, a doubtful row is ticked and the lines are taken in', async () => {
  const taken = { ...preview, lines: [line(2, 'new'), line(3, 'known'), line(4, 'possible', true), line(5, 'stored')], upload: 'u-1' };
  const again = { ...preview, lines: [line(2, 'new'), line(3, 'known'), line(4, 'possible', true), line(5, 'stored')] };
  const { uploads, paths } = store((path) => ({ body: !path.includes('dryRun') ? taken : path.includes('add=') ? again : preview }));
  await uploads.load();
  await uploads.check(file);
  uploads.tick(3, true);
  uploads.tick(3, false);
  uploads.tick(4, true);
  const checked = uploads.upload() as Checked;
  assert.equal(taking(checked.result, checked.add), 2);
  await Promise.all([uploads.take(), uploads.take()]);
  assert.deepEqual(paths.slice(1), ['/api/bank/accounts/one/uploads?dryRun=true', '/api/bank/accounts/one/uploads?dryRun=true&add=4', '/api/bank/accounts/one/uploads?add=4']);
  const done = uploads.upload() as Extract<UploadState, { kind: 'taken' }>;
  assert.equal(takenWords(done.result, done.shown), 'Took in 2 lines.');
  assert.equal(takenWords(done.result, [2, 3]), 'Took in 2 lines, but not the ones shown: the account changed while they were stored.');
  uploads.choose('two');
  assert.equal(uploads.upload().kind, 'idle');
});

test('new lines are taken in with nothing ticked', async () => {
  const { uploads, paths } = store((path) => ({ body: path.includes('dryRun') ? preview : { ...preview, upload: 'u-1' } }));
  await uploads.load();
  await uploads.check(file);
  await uploads.take();
  assert.equal(paths.at(-1), '/api/bank/accounts/one/uploads');
  const done = uploads.upload() as Extract<UploadState, { kind: 'taken' }>;
  assert.equal(takenWords(done.result, done.shown), 'Took in 1 line.');
});

test('the preview says what is doubtful first and what is left out', () => {
  const view = seen(preview as Checked['result']);
  assert.deepEqual(view.rows.map(({ row }) => row), [4, 3, 2, 5]);
  assert.equal(view.summary, '4 lines: 1 new, 1 possibly in already, 1 in already, 1 taken in from this file before.');
  assert.equal(view.leftOut, 'Left out: 1 line of zero and 2 lines dated before the account’s first date.');
  assert.equal(takenWords({ ...preview, upload: null } as Checked['result'], [2]), 'Nothing was taken in. Check the file again to see what is in already.');
  const long = seen({ ...preview, lines: [...Array.from({ length: 250 }, (_, at) => line(at + 2, 'new')), line(300, 'known')] } as Checked['result']);
  assert.deepEqual([long.rows.length, long.rows[0]?.row, long.more], [200, 300, 51]);
  const doubtful = seen({ ...preview, lines: Array.from({ length: 250 }, (_, at) => line(at + 2, 'possible')) } as Checked['result']);
  assert.deepEqual([doubtful.rows.length, doubtful.more], [250, 0]);
});

test('a late answer is dropped, and nothing is ticked while the lines are being taken in', async () => {
  const { uploads, paths } = store(() => ({ body: preview }));
  await uploads.load();
  const late = uploads.check(file);
  uploads.choose('two');
  await late;
  assert.equal(uploads.upload().kind, 'idle');
  await uploads.check(file);
  const taken = uploads.take();
  uploads.tick(4, true);
  assert.equal((uploads.upload() as Extract<UploadState, { kind: 'taking' }>).add.size, 0);
  uploads.forget();
  await taken;
  assert.equal(uploads.upload().kind, 'idle');
  assert.equal(paths.at(-1), '/api/bank/accounts/two/uploads?dryRun=true');
});

test('lines that changed since the check are not taken in but shown again', async () => {
  const later = { ...preview, lines: [line(2, 'new'), line(3, 'new'), line(4, 'possible'), line(5, 'stored')] };
  let body = preview;
  const { uploads, paths } = store(() => ({ body }));
  await uploads.load();
  await uploads.check(file);
  body = later;
  await uploads.take();
  const shown = uploads.upload() as Checked;
  assert.deepEqual([shown.kind, shown.changed, taking(shown.result, shown.add)], ['checked', true, 2]);
  assert.ok(paths.slice(1).every((path) => path.includes('dryRun=true')));
});

test('an answer that is not the agreed shape is refused', async () => {
  let body: unknown = preview;
  const { uploads } = store(() => ({ body }));
  await uploads.load();
  const [first] = preview.lines;
  const wrong = [
    { amount: { amount: '1.5', currency: 'NZD' } },
    { amount: { amount: '1', currency: 'AUD' } },
    { date: '2026-02-30' },
    { verdict: 'maybe' },
    { chosen: 'yes' },
    { row: -1 },
    { description: null },
    { amount: { amount: '1'.repeat(31), currency: 'NZD' } },
  ];
  const answers = [...wrong.map((change) => ({ ...preview, lines: [{ ...first, ...change }] })), { ...preview, zero: -1 }, { ...preview, early: '2' }, { ...preview, upload: 7 }];
  for (const answer of answers) {
    body = answer;
    await uploads.check(file);
    assert.equal(uploads.upload().kind, 'failed', JSON.stringify(answer));
  }
});

test('only a lost answer to storing is unsure, not one to the check before it', async () => {
  let lost = 'add=';
  const { uploads } = store((path) => ({ body: path.includes(lost) && !path.endsWith('uploads?dryRun=true') ? {} : path.includes('add=') ? { ...preview, lines: [line(2, 'new'), line(3, 'known'), line(4, 'possible', true), line(5, 'stored')] } : preview }));
  await uploads.load();
  const words: string[] = [];
  for (const at of ['add=', 'uploads?add=']) {
    lost = at;
    await uploads.check(file);
    uploads.tick(4, true);
    await uploads.take();
    const failed = uploads.upload() as Extract<UploadState, { kind: 'failed' }>;
    words.push(`${failed.step}: ${problem(failed.step, failed.error)}`);
  }
  assert.deepEqual(words, [
    'check: Something went wrong on our side. Nothing was taken in. Try again.',
    'take: We could not tell whether the lines were taken in. Check the file again: lines already in are marked.',
  ]);
});

test('a refused file names its rows, and a missing permission says so', async () => {
  let status = 422;
  const { uploads } = store(() => ({ status, body: { error: { code: 'rejected', requestId: 'r-1', details: [{ code: 'bad_date', row: 3, column: 'Date' }] } } }));
  await uploads.load();
  await uploads.check(file);
  const failed = uploads.upload() as Extract<UploadState, { kind: 'failed' }>;
  assert.equal(problem(failed.step, failed.error), 'Nothing was taken in. Correct the file and check it again.');
  assert.equal(rowProblem(failed.error.details[0]!), 'Row 3, Date: This is not a date as this account’s export writes it.');
  status = 403;
  await uploads.check(file);
  assert.match(problem('check', (uploads.upload() as typeof failed).error), /permission/);
});

test('lines taken in behind a lost answer are said to be in the account, and only then', async () => {
  for (const [arrives, kind] of [[true, 'arrived'], [false, 'failed']] as const) {
    let taken = false;
    const held = { ...preview, lines: preview.lines.map((each) => (each.verdict === 'new' ? { ...each, verdict: 'stored', chosen: false } : each)) };
    const { uploads } = store((path) => {
      if (path.includes('dryRun')) return { body: taken && arrives ? held : preview };
      taken = true;
      return { status: 500, body: { error: { code: 'internal' } } };
    });
    await uploads.load();
    await uploads.check(file);
    await uploads.take();
    assert.equal(uploads.upload().kind, kind);
  }
});

test('lines only partly in the account after a lost answer are not said to be in', async () => {
  let taken = false;
  const two = { ...preview, lines: [line(2, 'new'), line(3, 'new')] };
  const half = { ...preview, lines: [line(2, 'stored'), line(3, 'new')] };
  const { uploads } = store((path) => {
    if (path.includes('dryRun')) return { body: taken ? half : two };
    taken = true;
    return { status: 500, body: { error: { code: 'internal' } } };
  });
  await uploads.load();
  await uploads.check(file);
  await uploads.take();
  assert.equal(uploads.upload().kind, 'failed');
});

test('wrong headings are answered with the ones the account needs, where they can be read', async () => {
  let mapping: unknown = { mapping: { skip: 0, date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: { in: 'Credit', out: 'Debit' }, description: ['Details', 'Date'] } };
  const { uploads } = store((path) =>
    path.endsWith('mapping') ? { body: mapping } : { status: 422, body: { error: { code: 'rejected', requestId: 'r-1', details: [{ code: 'bad_header', row: 1 }] } } },
  );
  await uploads.load();
  const said: string[] = [];
  for (const answer of [mapping, {}]) {
    mapping = answer;
    await uploads.check(file);
    const failed = uploads.upload() as Extract<UploadState, { kind: 'failed' }>;
    said.push(rowProblem(failed.error.details[0]!, failed.headings));
  }
  assert.deepEqual(said, [
    'Row 1: The headings are not the ones set for this account, which needs these: Date, Credit, Debit, Details. Choose this account’s export from the bank.',
    'Row 1: The headings are not the ones set for this account. Choose this account’s export from the bank.',
  ]);
});
