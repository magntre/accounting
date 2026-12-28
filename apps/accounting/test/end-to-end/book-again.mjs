import pg from 'pg';
import { Database } from './dist/apps/accounting/src/database/database.js';
import { bookPayRunAgain } from './dist/apps/accounting/src/menu/again.js';
import { listRefused } from './dist/apps/accounting/src/menu/refused.js';

const [tenant, key, lockedThrough, bookOn] = process.argv.slice(2);
const database = new Database(new pg.Pool({ connectionString: process.env.ACCOUNTING_DATABASE }));
try {
  const offered = await database.withTenant(tenant, (client) => listRefused(client, tenant));
  const asked = await database.withTenant(tenant, async (client) => {
    const { rows } = await client.query(
      `SELECT p.id AS posting, u.id AS "user" FROM postings p JOIN users u ON u.tenant_id = p.tenant_id
       WHERE p.tenant_id = $1 AND p.external_id = $2 AND p.state = 'refused' ORDER BY p.created_at DESC LIMIT 1`,
      [tenant, key],
    );
    return rows[0];
  });
  const done = await bookPayRunAgain(database, { ...asked, tenant, now: new Date(), late: { lockedThrough, bookOn } });
  const listed = offered.bookings.filter(({ step }) => step === 'pay_run').map(({ posting }) => posting);
  console.log(`offered ${listed.length}${listed.includes(asked.posting) ? ', this one' : ''}: ${JSON.stringify(done)}`);
} finally {
  await database.close();
}
