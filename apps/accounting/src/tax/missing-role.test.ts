import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingRoles, noRole } from './missing-role.ts';

test('every missing role is named at once, in words and by its role', () => {
  const missing = missingRoles((role) => role === 'tax', 'fx_result', 'tax', 'tax_pending', 'fx_clearing');
  assert.deepEqual(noRole(...missing), {
    code: 'no_role',
    value: 'fx_result tax_pending fx_clearing',
    message:
      'the books need an account for exchange gains and losses, an account for GST on unpaid invoices and bills ' +
      'and an account for money moving between currencies: run accounts role for fx_result, tax_pending, fx_clearing',
  });
  assert.equal(noRole('tax').message, 'the books need an account for GST: run accounts role for tax');
});
