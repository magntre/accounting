import type { Pool, PoolClient } from 'pg';

export type Work<T> = (client: PoolClient) => Promise<T>;

const tenantId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const nil = '00000000-0000-0000-0000-000000000000';
const limits =
  "SET LOCAL lock_timeout = '2s'; SET LOCAL statement_timeout = '10s'; " +
  "SET LOCAL idle_in_transaction_session_timeout = '30s'";

export function isTenant(text: string): boolean {
  return tenantId.test(text) && text !== nil;
}

export class Database {
  #pool: Pool;

  constructor(pool: Pool) {
    this.#pool = pool;
  }

  async withTenant<T>(tenant: string, work: Work<T>): Promise<T> {
    if (!isTenant(tenant)) throw new Error('not a tenant id');
    return this.#transaction(async (client) => {
      await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenant]);
      return work(client);
    });
  }

  withLookup<T>(key: string, work: Work<T>): Promise<T> {
    return this.#transaction(async (client) => {
      await client.query('SELECT set_config($1, $2, true)', ['app.lookup', key]);
      return work(client);
    });
  }

  read<T>(work: Work<T>): Promise<T> {
    return this.#transaction(work);
  }

  close(): Promise<void> {
    return this.#pool.end();
  }

  async #transaction<T>(work: Work<T>): Promise<T> {
    const client = await this.#pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      await client.query(limits);
      const result = await work(client);
      const { command } = await client.query('COMMIT');
      if (command !== 'COMMIT') throw new Error('the transaction was rolled back');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => (broken = true));
      throw error;
    } finally {
      client.release(broken);
    }
  }
}
