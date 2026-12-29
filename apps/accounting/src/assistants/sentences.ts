import { faultWords, reportFaults } from '../../../../libs/api/src/refusal-words.ts';
import type { ToolName } from './marks.ts';

const forAssistant: Record<string, string> = {
  bad_parts: 'these parts do not fit together. Check what each field is described as',
  tax_code: 'this GST code cannot be used in this part. coding_choices lists the codes',
  'unknown-tax-code': 'there is no such GST code. coding_choices lists the codes',
  paid: 'the amount does not fit what is still to pay or to give back on that document',
  bad_currency: 'this currency cannot be used here',
  held_kind: 'held is deposit or money. Ask the person which this money is. A voucher is not built yet',
  contact_needed: 'say whose money this is: give the customer as the contact',
  too_many_proposals: 'too many proposals are waiting. A person has to decide them on the Bank page first',
  which_side: 'more than one transfer could be the other side of this one. Give the id of the other line in other',
  direction: 'a conversion needs one line of money that went out and one of money that came in, from two accounts',
  same_currency: 'both accounts have one currency. Code each line to the other account with prepare_coding',
  apart: 'these lines are far apart in time. Check that they are the same money',
};

const byColumn: Record<string, string> = {
  'bad_amount.taken': 'what was taken is a decimal amount above zero, without a sign',
  'bad_amount.fee': 'the fee is a decimal amount without a sign, zero or more, less than what was taken and not too large to book',
  'twice.account': 'one part takes each currency out of a gateway account: add its amounts up',
  'unknown_account.feeAccount': 'a fee needs feeAccount, the code of an account that exists',
};

const next: Record<string, string> = {
  held: 'A person says on the Bank page whether it is a duplicate, before it can be coded.',
  excluded: 'A person puts it back on the Bank page, before it can be coded.',
  coded: 'Only a person can do that, on the Bank page.',
  other_currency: 'Use prepare_conversion with this line and the line on the other account, from list_bank_lines.',
  period_locked: 'A person decides how to record it.',
  'not-registered': 'Leave out the tax code.',
};

const codingTools: ReadonlySet<ToolName> = new Set(['coding_choices', 'prepare_coding', 'prepare_conversion']);

const sentence = (words: string) => `${words[0]!.toUpperCase()}${words.slice(1).replace(/\.$/, '')}.`;

export const heldBecause = `It may be the same as a line already stored. ${next.held}`;

export function refusalSentence(tool: ToolName, code: string, value?: string, column = ''): string | undefined {
  const report = !codingTools.has(tool) && Object.hasOwn(reportFaults, code) ? reportFaults[code] : undefined;
  const named = `${code}.${column}`;
  const own = Object.hasOwn(byColumn, named) ? byColumn[named] : Object.hasOwn(forAssistant, code) ? forAssistant[code] : undefined;
  const words = report ?? own ?? faultWords(code, value) ?? (Object.hasOwn(reportFaults, code) ? reportFaults[code] : undefined);
  if (words === undefined) return undefined;
  return [sentence(words), Object.hasOwn(next, code) && next[code]].filter(Boolean).join(' ');
}
