import { Metadata, status } from '@grpc/grpc-js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from './errors.ts';
import { asRange, everyPage, ledgerFailure, maxExportLines } from './report-queries.ts';

test('a range is two real dates, in order, under ten years apart', () => {
  assert.deepEqual(asRange({ from: '2026-04-01', to: '2036-03-31' }), { from: '2026-04-01', to: '2036-03-31' });
  for (const [from, to] of [
    ['2026-04-01', '2036-04-01'],
    ['2026-04-02', '2026-04-01'],
    ['2026-02-30', '2026-04-01'],
    ['2026-04-01', '9999-03-31'],
    ['', '2026-04-01'],
  ]) {
    assert.throws(() => asRange({ from, to }), ApiError, `${from} ${to}`);
  }
});

test('what the ledger says is told apart: try again, start the list again, or a fault', () => {
  const failed = (code: number, refusal?: string) => {
    const metadata = new Metadata();
    if (refusal) metadata.set('magntre-refusal', refusal);
    return ledgerFailure(Object.assign(new Error('no'), { code, metadata })) as ApiError | Error;
  };
  for (const code of [status.DEADLINE_EXCEEDED, status.UNAVAILABLE, status.ABORTED, status.RESOURCE_EXHAUSTED]) {
    assert.equal((failed(code) as ApiError).code, 'unavailable');
  }
  const token = failed(status.INVALID_ARGUMENT, 'PAGE_TOKEN_REFUSED') as ApiError;
  assert.deepEqual([token.code, token.details], ['bad_request', [{ code: 'page_token' }]]);
  assert.ok(!(failed(status.NOT_FOUND, 'NO_SUCH_LEDGER') instanceof ApiError));
});

test('an export reads every page, and stops when it is too long or does not move on', async () => {
  const pages = (size: number, last: number) => {
    let read = 0;
    return async () => ({ lines: Array(size).fill(0), next: ++read < last ? 'more' : null });
  };
  assert.equal((await everyPage(pages(2, 3))).length, 3);
  const tokens: (string | undefined)[] = [];
  await everyPage(async (token?: string) => {
    tokens.push(token);
    return { lines: [0], next: tokens.length < 3 ? `after-${tokens.length}` : null };
  });
  assert.deepEqual(tokens, [undefined, 'after-1', 'after-2']);
  assert.equal((await everyPage(pages(maxExportLines, 1))).length, 1);
  await assert.rejects(everyPage(pages(maxExportLines + 1, 1)), { code: 'too_large' });
  await assert.rejects(everyPage(pages(0, 3)), { code: 'unavailable' });
});
