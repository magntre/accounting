import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { request } from 'node:https';
import * as data from './data.ts';

const tenant = readFileSync('/tenant', 'utf8').trim();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date());
const dates = data.calendar(today);
const webPort = process.env.MAGNTRE_WEB_PORT!;
const signInPort = process.env.DEMO_SIGNIN_PORT!;

function cli(args: string, input = '', extra: string[] = []): Promise<string> {
  const argv = ['/app/dist/apps/accounting/src/main.js', ...args.split(' '), '--tenant', tenant, ...extra];
  const child = spawn('node', argv);
  let out = '';
  let problem = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (problem += chunk));
  child.stdin.on('error', () => {});
  child.stdin.end(input);
  return new Promise((resolve, reject) => {
    child.on('close', (status) =>
      status === 0 ? resolve(out) : reject(new Error(`accounting ${args} failed (${status}): ${problem}${out}`)));
  });
}

type Answer = { status: number; headers: Record<string, any>; body: any };

function https(host: string, port: number, path: string, headers: Record<string, string>, body?: object): Promise<Answer> {
  const options = {
    host,
    port,
    path,
    method: body ? 'POST' : 'GET',
    servername: 'localhost',
    ca: readFileSync('/web/server.pem'),
    headers: body ? { ...headers, 'content-type': 'application/json' } : headers,
  };
  return new Promise((resolve, reject) => {
    const sent = request(options, (response) => {
      let text = '';
      response.on('data', (chunk) => (text += chunk));
      response.on('end', () => resolve({
        status: response.statusCode!,
        headers: response.headers,
        body: text && response.headers['content-type']?.includes('json') ? JSON.parse(text) : text,
      }));
    });
    sent.on('error', reject).end(body && JSON.stringify(body));
  });
}

const cookies = new Map<string, string>();

async function web(path: string, body?: object): Promise<any> {
  const headers = {
    host: `localhost:${webPort}`,
    origin: `https://localhost:${webPort}`,
    cookie: [...cookies].map((pair) => pair.join('=')).join('; '),
  };
  const answer = await https('accounting', 8443, path, headers, body);
  for (const cookie of answer.headers['set-cookie'] ?? []) {
    const [name, value] = cookie.split(';')[0].split('=');
    cookies.set(name, value);
  }
  if (answer.status >= 400) throw new Error(`${path} answered ${answer.status}: ${JSON.stringify(answer.body)}`);
  return answer.status === 303 ? answer.headers.location : answer.body;
}

async function signIn() {
  const added = await cli('users add --provider test', '', ['--name', data.userName]);
  const code = /code: (\S+)/.exec(added)![1];
  const { redirect } = await web('/api/signin', { provider: 'test', code });
  const at = new URL(redirect);
  const granted = await https('accounting', Number(signInPort), at.pathname + at.search, { host: at.host });
  const back = new URL(granted.headers.location);
  const landed = await web(back.pathname + back.search);
  if (landed.includes('error')) throw new Error(`the demo user could not sign in: ${landed}`);
}

async function books() {
  await cli('setup --country NZ --currency NZD --time-zone Pacific/Auckland', '', ['--name', data.businessName]);
  await cli('accounts import', data.chart);
  await cli(`tax set --from ${dates.registeredFrom} --basis payments --filing-months 2 --cycle-end 3`);
  await cli(`opening-balances --date ${dates.opening} --book`, data.openingBalances(dates.opening));
  await cli('open-items import --book', data.openItemsFile(dates.opening));
  for (const [role, account] of Object.entries(data.roles)) await cli(`accounts role --code ${account} --role ${role}`);
  for (const [role, account] of Object.entries(data.payrollAccounts)) {
    await cli(`payroll-accounts set --role ${role} --code ${account}`);
  }
  await cli('gateways set --gateway online-card --currency NZD --code 610');
  const mapping = JSON.stringify({
    skip: 0,
    date: { column: 'Date', format: 'DD/MM/YYYY' },
    amount: 'Amount',
    description: ['Details'],
  });
  await cli('bank add --account 100', mapping, ['--label', 'Everyday']);
  await cli('bank add --account 110', mapping, ['--label', 'Tax savings']);
}

const step = async (what: string, work: () => Promise<unknown>) => {
  console.log(`demo: ${what}`);
  await work();
};

await step('the books, the chart and the opening balances', books);
await step('the demo user', signIn);
await step('the last postings', () => cli('outbox deliver'));
