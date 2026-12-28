import type { PoolClient } from 'pg';

export async function lockInvoice(client: PoolClient, tenant: string, invoiceId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`invoice ${tenant} ${invoiceId}`]);
}
