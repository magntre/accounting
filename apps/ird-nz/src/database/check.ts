import * as shared from '../../../../libs/database/src/check.ts';
import type { Migration } from '../../../../libs/database/src/migrations.ts';

export const expectedTables: shared.Expected = {
  person_events: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
  persons: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep', 'keys'] },
};

export function judge(facts: shared.Facts, files: Migration[]): string[] {
  return shared.judge(facts, files, expectedTables);
}
