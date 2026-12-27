import { Metadata, status } from '@grpc/grpc-js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from './errors.ts';
import { asRange, everyPage, ledgerFailure, maxExportLines, asReturnAsked, asFiling, asReturnId, asAmendment, asDecision, asCodingSupplyInfo, wantingSupply } from './report-queries.ts';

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

test('a return preview takes a period end, and refuses any other field', () => {
  assert.deepEqual(asReturnAsked(undefined), {});
  assert.deepEqual(asReturnAsked({ periodEnd: '2028-03-31' }), { periodEnd: '2028-03-31' });
  for (const unknown of [{ tenant: 'x' }, { period_end: '2028-03-31' }]) {
    assert.throws(() => asReturnAsked(unknown), { code: 'bad_request' });
  }
  for (const periodEnd of ['soon', '2028-02-30', null, 20280331]) {
    assert.throws(() => asReturnAsked({ periodEnd }), { code: 'bad_request' });
  }
  const late = [{ periodEnd: '2027-09-30', include: false }];
  assert.deepEqual(asReturnAsked({ late }), { late });
  for (const bad of [
    [{ periodEnd: '2027-09-30' }],
    [{ periodEnd: '2027-09-30', include: 'no' }],
    [{ periodEnd: 'soon', include: true }],
    [...late, ...late],
    'all',
  ]) {
    assert.throws(() => asReturnAsked({ late: bad }), { code: 'bad_request' });
  }

});

test('a return is filed from a preview and a date, with short texts and no other field', () => {
  const given = { previewId: '00000000-0000-4000-8000-000000000001', filedOn: '2028-04-20' };
  assert.deepEqual(asFiling({ ...given, note: ' checked ' }), { ...given, reference: undefined, note: 'checked' });
  for (const wrong of [{ tenant: 'x' }, { previewId: 'x' }, { filedOn: 'today' }, { note: ' ' }, { reference: 'x'.repeat(101) }]) {
    assert.throws(() => asFiling({ ...given, ...wrong }), { code: 'bad_request' });
  }
});

test('a return is asked for by its id', () => {
  const id = '0c9e1a52-3f4d-4b8e-9a51-6d2f7c3b8e10';
  assert.equal(asReturnId(id), id);
  assert.throws(() => asReturnId('preview'), { code: 'not_found' });
});

test('an amendment names distinct items and its outcome is accepted or declined', () => {
  const id = '0190a000-0000-7000-8000-000000000001';
  const asked = { dueIds: [id], requestedOn: '2025-04-20' };
  assert.deepEqual(asAmendment(asked), { ...asked, reference: undefined, note: undefined });
  for (const dueIds of [[], [id, id], ['x'], id, Array.from({ length: 1001 }, () => id)]) {
    assert.throws(() => asAmendment({ ...asked, dueIds }), ApiError);
  }
  assert.throws(() => asAmendment({ ...asked, reference: 'x'.repeat(101) }), ApiError);
  const most = Array.from({ length: 1000 }, (_, at) => `0190a000-0000-7000-8000-${String(at).padStart(12, '0')}`);
  assert.equal(asAmendment({ ...asked, dueIds: most, reference: 'x'.repeat(100) }).dueIds.length, 1000);
  assert.deepEqual(asDecision({ outcome: 'declined', decidedOn: '2025-04-21' }), { outcome: 'declined', decidedOn: '2025-04-21' });
  assert.throws(() => asAmendment({ ...asked, note: 'x'.repeat(501) }), ApiError);
  assert.throws(() => asAmendment({ ...asked, requestedOn: '2025-02-30' }), ApiError);
  assert.equal(asDecision({ outcome: 'accepted', decidedOn: '2025-04-21' }).outcome, 'accepted');
  assert.throws(() => asDecision({ outcome: 'withdrawn', decidedOn: '2025-04-21' }), ApiError);
});

test('a late tax invoice of a coding takes its key and a real day, and nothing else', () => {
  assert.deepEqual(asCodingSupplyInfo({ key: 'acc:bank/1', heldOn: '2024-11-01' }), { key: 'acc:bank/1', heldOn: '2024-11-01' });
  for (const body of [{ heldOn: '2024-11-01' }, { key: 1, heldOn: '2024-11-01' }, { key: 'a', heldOn: '2024-02-30' }, { key: 'a', heldOn: '2024-11-01', tenant: 'x' }]) {
    assert.throws(() => asCodingSupplyInfo(body), ApiError);
  }
});

test('an unclaimed bill or coding can take its tax invoice, and another document or a journal cannot', () => {
  const wanted = (item: object) => wantingSupply(item as Parameters<typeof wantingSupply>[0]).supplyWanted;
  assert.equal(wanted({ document: { kind: 'bill' }, bankLineId: null }), true);
  assert.equal(wanted({ document: null, bankLineId: 'line' }), true);
  assert.equal(wanted({ document: { kind: 'invoice' }, bankLineId: 'line' }), undefined);
  assert.equal(wanted({ document: null, bankLineId: null }), undefined);
});
