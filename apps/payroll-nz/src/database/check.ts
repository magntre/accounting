import * as shared from '../../../../libs/database/src/check.ts';
import type { Migration } from '../../../../libs/database/src/migrations.ts';

const { tenantPolicy, lookedUp } = shared;

export const expectedTables: shared.Expected = {
  declarations: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  employees: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'kept', 'keys'] },
  employers: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  employer_names: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  employments: { policies: [tenantPolicy], triggers: ['empty', 'keep', 'kept', 'keys'] },
  replaced_values: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  employee_events: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  events: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  hours: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  hours_approvals: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  leave: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  leave_approvals: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  working_day_answers: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  holiday_pay_agreements: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_runs: { policies: [tenantPolicy], triggers: ['empty', 'keep'], deletes: true },
  pay_run_pays: { policies: [tenantPolicy], triggers: ['empty', 'keep'], deletes: true },
  pay_run_left_out: { policies: [tenantPolicy], triggers: ['empty', 'keep'], deletes: true },
  pay_elsewhere: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_run_approvals: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_run_overpayments: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_run_marks: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_run_journal_ids: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_run_journals: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_run_postings: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  pay_run_posting_answers: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  identities: { policies: lookedUp.identities, triggers: [] },
  link_codes: { policies: lookedUp.linkCodes, triggers: [] },
  sessions: { policies: lookedUp.sessions, triggers: [], deletes: true },
  users: { policies: [tenantPolicy], triggers: [] },
  opening_days: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  opening_leave: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  opening_pay: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  switches: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  imports: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  terms: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
};

export function judge(facts: shared.Facts, files: Migration[]): string[] {
  return shared.judge(facts, files, expectedTables);
}
