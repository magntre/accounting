import { lookedUp, tenantPolicy, type Expected } from '../../database/src/check.ts';

export const userTables: Expected = {
  events: { policies: [tenantPolicy], triggers: ['empty', 'keep'] },
  identities: { policies: lookedUp.identities, triggers: [] },
  link_codes: { policies: lookedUp.linkCodes, triggers: [] },
  sessions: { policies: lookedUp.sessions, triggers: [], deletes: true },
  users: { policies: [tenantPolicy], triggers: [] },
};
