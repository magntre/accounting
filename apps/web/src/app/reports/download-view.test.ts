import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../../../../../libs/web/src/api.ts';
import { downloadProblem } from './download-view.ts';

test('a file that cannot be made is said in words that tell what to do', () => {
  const said = (status: number, code: string, detail?: string) => downloadProblem(new ApiError(status, code, 'r', detail ? [{ code: detail }] : []));
  assert.match(said(413, 'too_large', 'too_large'), /Choose a shorter period/);
  assert.match(said(429, 'too_many_requests'), /Try again in a minute/);
  assert.match(said(403, 'forbidden'), /not allowed/);
  assert.match(said(503, 'unavailable'), /ledger did not answer/);
  assert.match(said(0, 'unreachable'), /did not arrive/);
  assert.match(said(500, 'internal'), /could not be made/);
});
