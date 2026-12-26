import { createHash, randomBytes } from 'node:crypto';
import { chownSync, readFileSync, writeFileSync } from 'node:fs';

const config = JSON.parse(readFileSync('/core/config.json', 'utf8'));
const tenant = readFileSync('/tenant', 'utf8').trim();

const secret = randomBytes(32).toString('base64url');
config.callers = [
  ...config.callers.filter((caller: { name: string }) => caller.name !== 'demo-sender'),
  {
    name: 'demo-sender',
    secrets: [createHash('sha384').update(secret).digest('base64url')],
    grants: [{ target: 'accounting', tenants: [tenant], scopes: ['accounting.bank_lines', 'accounting.invoices', 'accounting.payroll'] }],
  },
];
writeFileSync('/core/config.json', `${JSON.stringify(config, null, 2)}\n`);
writeFileSync('/demo/state/caller.secret', secret, { mode: 0o400 });
chownSync('/demo/state/caller.secret', 1000, 1000);
