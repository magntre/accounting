import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base32, enrolmentUri, matchingStep, newSecret, stepAt, totpCode } from './totp.ts';

const secret = Buffer.from('12345678901234567890');
const at = (seconds: number) => new Date(seconds * 1000);

test('the codes are the last six digits of the published RFC 6238 SHA-1 values', () => {
  const published = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ] as const;
  for (const [seconds, value] of published) assert.equal(totpCode(secret, stepAt(at(seconds))), value.slice(2));
});

test('one step early or late is accepted, two are not', () => {
  const now = at(1111111111);
  const step = stepAt(now);
  for (const near of [step - 1, step, step + 1]) assert.equal(matchingStep(secret, totpCode(secret, near), now), near);
  for (const far of [step - 2, step + 2]) assert.equal(matchingStep(secret, totpCode(secret, far), now), undefined);
});

test('a code is accepted only for a step later than the last one accepted', () => {
  const now = at(1111111111);
  const step = stepAt(now);
  assert.equal(matchingStep(secret, totpCode(secret, step), now, step), undefined);
  assert.equal(matchingStep(secret, totpCode(secret, step - 1), now, step), undefined);
  assert.equal(matchingStep(secret, totpCode(secret, step + 1), now, step), step + 1);
});

test('spaces are dropped and anything but six digits is no code', () => {
  const now = at(59);
  assert.equal(matchingStep(secret, ' 287 082 ', now), 1);
  for (const typed of ['', '28708', '94287082', '28708a']) assert.equal(matchingStep(secret, typed, now), undefined);
});

test('a new secret is 160 random bits', () => {
  assert.equal(newSecret().length, 20);
  assert.notDeepEqual(newSecret(), newSecret());
});

test('a secret is shown in base32 and as an address an app reads', () => {
  assert.equal(base32(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(
    enrolmentUri(Buffer.from('foo'), 'Magntre Accounting', 'Sam & Co'),
    'otpauth://totp/Magntre%20Accounting:Sam%20%26%20Co?secret=MZXW6&issuer=Magntre%20Accounting',
  );
});
