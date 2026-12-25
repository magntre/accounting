import * as shared from '../../../../libs/database/src/check.ts';
import type { Migration } from '../../../../libs/database/src/migrations.ts';

export const expectedTables: shared.Expected = {
  declarations: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  employees: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep', 'keys'] },
  employers: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  employments: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep', 'keys', 'once'] },
  events: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  opening_days: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  opening_leave: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  opening_pay: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  switches: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  imports: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  terms: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
};

export function judge(facts: shared.Facts, files: Migration[]): string[] {
  return shared.judge(facts, files, expectedTables);
}
