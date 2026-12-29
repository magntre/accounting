import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import { describe } from '../books/file-texts.ts';
import type { Words } from '../books/file-texts.ts';

const words: Words = {
  bad_amount: 'This is not an amount in the currency of your books.',
  both_sides: 'Debit and credit are both filled in.',
  no_account: 'The row has no account code. If it is their total row, type its text and give the column it is in.',
  no_amount: 'The row has no amount.',
  outside_year: 'The date in the row is not the date asked for.',
  long_text: 'The name in the row is over 500 characters.',
  no_rows: 'The file has no row with an amount.',
  total_row: 'The file must have exactly one row with that total text.',
  total_differs: 'The total row does not agree with the rows.',
  too_large_total: 'The amounts add up to more than can be stored.',
  bad_mapping: 'The columns chosen cannot be used.',
  unbalanced: 'Debits and credits of the file differ. Check the columns chosen.',
  unknown_code: 'An account chosen is no longer in the chart.',
  before_opening: 'The date is before the books start.',
  no_balance_date: 'The books have no balance date. Choose it on Settings, Your business.',
  no_retained: 'There are profits of earlier years. Choose our account for them, and match theirs to it.',
  foreign_profit: 'An income or expense account holds a foreign currency, which cannot be compared.',
  no_rate: 'A foreign balance has no exchange rate for that day.',
  too_large: 'A foreign balance is too large to value on that day.',
  changed_while_reading: 'The books changed while they were read. Compare again.',
};

export const compareProblem = (detail: ErrorDetail) =>
  detail.code === 'no_rate' && detail.value ? `A balance in ${detail.value} has no exchange rate for that day.` : describe(detail, words);
