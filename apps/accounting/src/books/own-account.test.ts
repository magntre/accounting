import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countries } from '../countries/countries.ts';
import { offerFor } from './own-account.ts';

const country = countries.find(({ code }) => code === 'NZ')!.reportLines;

test('the report lines offered fit the type, with the usual one and what the name suggests', () => {
  const offer = offerFor({ name: 'Insurance', type: 'expense' }, country);
  assert.equal(offer.suggested, 'insurance');
  assert.notEqual(offer.usual, null);
  const fits = country.lines.filter(({ type }) => type === 'expense').map(({ key }) => key);
  assert.deepEqual(offer.lines.map(({ key }) => key), fits);
  assert.equal(offerFor({ name: 'Insurance', type: 'income' }, country).lines.some(({ key }) => key === 'insurance'), false);
});
