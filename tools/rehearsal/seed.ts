import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const tenant = readFileSync('/tenant', 'utf8').trim();

function cli(args: string, input = '', extra: string[] = []): string {
  const argv = ['/app/dist/apps/accounting/src/main.js', ...args.split(' '), '--tenant', tenant, ...extra];
  const done = spawnSync('node', argv, { input, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`accounting ${args} failed (${done.status}): ${done.stderr}${done.stdout}`);
  return done.stdout;
}

const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
const written = (date: string) => date.split('-').reverse().join('/');

cli('setup --country NZ --currency NZD --time-zone Pacific/Auckland', '', ['--name', 'Rehearsal Traders (invented)']);
cli('accounts import', `code,name,type
100,Cheque account,asset
620,Customers who owe us,asset
800,Suppliers we owe,liability
900,Owner's funds put in,equity
200,Sales invoiced,income
420,Power and phone,expense
440,Bank fees,expense
`);
cli(
  'bank add --account 100',
  JSON.stringify({ skip: 0, date: { column: 'Date', format: 'DD/MM/YYYY' }, amount: 'Amount', description: ['Details'] }),
  ['--label', 'Everyday', '--first-date', day(10)],
);
cli(
  'bank import --account 100 --save',
  ['Date,Amount,Details', `${written(day(6))},-115.00,Example Power Company`, `${written(day(4))},-8.50,Monthly account fee`, ''].join('\n'),
);
const added = cli('users add --provider test', '', ['--name', 'Robin Vale']);
console.log(/code: (\S+)/.exec(added)![1]);
