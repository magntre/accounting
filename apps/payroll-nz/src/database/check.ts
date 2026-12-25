import * as shared from '../../../../libs/database/src/check.ts';
import type { Migration } from '../../../../libs/database/src/migrations.ts';

export const expectedTables: shared.Expected = {
  employers: { policies: [shared.tenantPolicy], triggers: ['empty', 'keep'] },
};

export function judge(facts: shared.Facts, files: Migration[]): string[] {
  return shared.judge(facts, files, expectedTables);
}
