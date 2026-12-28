import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:https';
import * as data from './data.ts';

const platform = (await import('/app/dist/libs/platform/src/index.js' as string)) as typeof import('../../libs/platform/src/index.ts');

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

async function sender() {
  const core = platform.connectCore({
    address: 'core:8443',
    ca: readFileSync('/pki/core-ca.pem'),
    secret: () => readFileSync('/demo/caller.secret', 'utf8'),
  });
  const ca = readFileSync('/pki/server-ca.pem');
  return async (proto: string, service: string, method: string, message: object) => {
    const Service = platform.loadService(new URL(`file:///app/dist/proto/magntre/${proto}`), service);
    const client = new Service('accounting-feed:8443', platform.channelCredentials(ca));
    const { token } = await core.mint({ target: 'accounting', tenant, methods: [`/${service}/${method}`] });
    try {
      return (await platform.unary(client, method, message, `Bearer ${token}`)) as Record<string, any>;
    } finally {
      client.close();
    }
  };
}

const amount = (cents: bigint) => ({ amount: String(cents), currency: 'NZD' });

async function sendInvoices(send: Awaited<ReturnType<typeof sender>>) {
  for (const invoice of data.invoices(dates)) {
    const { number, customer, what, date, due, cents, payment, credit } = invoice;
    const tax = data.gstIn(cents);
    const line = (total: bigint, description: string) =>
      ({ description, net: amount(total - data.gstIn(total)), tax: amount(data.gstIn(total)) });
    const slug = customer.toLowerCase().replaceAll(/[^a-z]+/g, '-');
    const answer = await send('invoices/v1/invoices.proto', 'magntre.invoices.v1.InvoiceService', 'ReceiveInvoice', {
      contact: {
        source_id: slug,
        changed_at: `${dates.opening}T00:00:00Z`,
        name: customer,
        email: `${slug}@example.invalid`,
        country: 'NZ',
        address_lines: ['1 Example Street', 'Invented Town'],
      },
      invoice: {
        id: number,
        number,
        billing_date: date,
        due_date: due,
        total: amount(cents),
        tax_total: amount(tax),
        closed: false,
        lines: [line(cents, what)],
      },
      payments: payment ? [{
        id: `pay-${number}`,
        gateway: payment.gateway,
        date: payment.date,
        amount: amount(payment.cents),
        applied_amount: amount(payment.cents),
      }] : [],
      credit_notes: credit
        ? [{ id: `cn-${number}`, number: `C-${number}`, date: today, lines: [line(credit, 'Shelf not supplied')] }]
        : [],
      sent_at: new Date().toISOString(),
    });
    const expected = data.isHeld(invoice) ? 'INVOICE_OUTCOME_HELD' : 'INVOICE_OUTCOME_ACCEPTED';
    if (answer.outcome !== expected) throw new Error(`invoice ${number}: ${answer.outcome} ${answer.held_reason}`);
  }
}

async function sendPayRuns(send: Awaited<ReturnType<typeof sender>>) {
  for (const date of data.payRuns(dates)) {
    const lines = Object.entries(data.payAmounts).map(([role, cents]) => ({
      role: `ROLE_${role.toUpperCase()}`,
      amount: String(cents),
      ...(role === 'wages' || role === 'employer_retirement' ? {}
        : { due_date: role === 'net_pay_payable' ? date : data.inMonth(date, 1, 20) }),
    }));
    const answer = await send('payroll/v1/payroll.proto', 'magntre.payroll.v1.PayrollService', 'PostPayRun',
      { id: `pay-${date}`, pay_date: date, currency: 'NZD', lines });
    if (!['POSTING_STATE_BOOKED', 'POSTING_STATE_SAVED'].includes(answer.state)) {
      throw new Error(`pay run of ${date}: ${answer.state} ${answer.reason}`);
    }
  }
}

async function sendHeldLine(send: Awaited<ReturnType<typeof sender>>, lines: data.Line[]) {
  const bound = await cli('bank feed --account 100 --sub demo-sender');
  const account = /account (\S+)/.exec(bound)![1];
  const twin = lines.findLast((line) => line.bank === '100' && line.details.startsWith('Fuel'))!;
  const date = data.addDays(twin.date, 1) < today ? data.addDays(twin.date, 1) : twin.date;
  const answer = await send('bank/v1/bank.proto', 'magntre.bank.v1.BankService', 'ImportLines', {
    bank_account_id: account,
    from_date: date,
    to_date: date,
    pulled_at: new Date().toISOString(),
    lines: [{ id: 'demo-feed-1', date, amount: amount(twin.cents), description: 'CARD PURCHASE FUEL' }],
  });
  if (answer.held !== 1) throw new Error(`the feed line was not held: ${JSON.stringify(answer)}`);
}

async function upload(bank: '100' | '110', lines: data.Line[]) {
  if (!lines.length) return;
  await cli(`bank import --account ${bank} --save`, data.statement(lines));
}

async function book(parts: string, line: string, attempt = 1): Promise<void> {
  try {
    await cli('bank code --book', parts, ['--line', line]);
  } catch (error) {
    const why = String(error);
    if (attempt > 1 && why.includes('the line is coded already')) return;
    if (attempt === 5 || !why.includes('lock timeout')) throw error;
    await book(parts, line, attempt + 1);
  }
}

async function code(lines: data.Line[]) {
  const listed = [...(await cli('bank lines --account 100')).split('\n'), ...(await cli('bank lines --account 110')).split('\n')];
  const documents = (await cli('open-items list')).split('\n');
  const idOf = (rows: string[], text: string) => {
    const row = rows.find((candidate) => candidate.includes(text));
    if (!row) throw new Error(`nothing is listed for ${text}`);
    return row.split(' ')[0]!;
  };
  const waiting = [...lines];
  const one = async () => {
    for (let line = waiting.shift(); line; line = waiting.shift()) {
      const parts = line.parts.map(({ cents, ...to }) => 'document' in to
        ? { document: idOf(documents, ` ${to.document} of `), amount: data.money(cents) }
        : { ...to, amount: data.money(cents), ...(to.tax === 'standard_purchase' ? { supplyInfo: 'held' } : {}) });
      await book(JSON.stringify(parts), idOf(listed, line.details));
    }
  };
  await Promise.all([one(), one(), one(), one()]);
}

async function books() {
  await cli('setup --country NZ --currency NZD --time-zone Pacific/Auckland', '', ['--name', data.businessName]);
  await cli('accounts import', data.chart);
  await cli(`accounts role --code ${data.roles.tax_pending} --role tax_pending`);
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

function taxPayment(end: string, toPay: bigint): data.Line {
  const date = data.inMonth(end, 1, 28);
  return {
    bank: '100',
    date,
    cents: -toPay,
    details: `Inland Revenue GST to ${end}`,
    parts: [{ account: '820', tax: 'outside', cents: -toPay }],
  };
}

async function periods(lines: data.Line[]) {
  const markLeft = data.addDays(today, -21);
  let due: data.Line | undefined = taxPayment(dates.opening, data.openingGst);
  await cli(`tax mark-external --period ${dates.periods[0]}`);
  let from = dates.opening;
  for (const [number, end] of dates.periods.slice(1).entries()) {
    const chunk = lines.filter((line) => line.date > from && line.date <= end && line.date <= markLeft);
    if (due && due.date < today) {
      await upload('100', [due]);
      chunk.push(due);
    }
    await code(chunk);
    from = end;
    due = undefined;
    if (number === 5) break;
    await cli('outbox deliver');
    const preview = await web('/api/tax/returns/preview', { periodEnd: end });
    const toPay = BigInt(preview.toPay.amount);
    if (number < 3) await cli(`tax mark-external --period ${end}`);
    else await web('/api/tax/returns', { previewId: preview.id, filedOn: data.addDays(end, 20) });
    due = taxPayment(end, toPay);
  }
  await code(lines.filter((line) => line.date > from && line.date <= markLeft));
}

const lines = data.bankLines(dates);
const step = async (what: string, work: () => Promise<unknown>) => {
  console.log(`demo: ${what}`);
  await work();
};

await step('the books, the chart and the opening balances', books);
await step('the demo user', signIn);
await step('supplier contacts', async () => {
  for (const supplier of data.suppliers) {
    const { contacts } = await web(`/api/contacts?search=${encodeURIComponent(supplier.name)}`);
    const { changedAt } = await web(`/api/contacts/${contacts[0].id}`);
    await web(`/api/contacts/${contacts[0].id}`, { ...supplier, taxNumber: '', changedAt });
  }
});
await step('bank statement files', async () => {
  await upload('100', lines.filter((line) => line.bank === '100'));
  await upload('110', lines.filter((line) => line.bank === '110'));
});
const send = await sender();
await step('invoices', () => sendInvoices(send));
await step('pay runs', () => sendPayRuns(send));
await step('a line from a bank feed that waits to be checked', () => sendHeldLine(send, lines));
await step('a journal', () => cli('journal book --book', JSON.stringify({
  id: randomUUID(),
  date: dates.periods.at(-1),
  reason: 'Wear of tools and machinery for the year',
  lines: [
    { account: '480', side: 'debit', amount: '2100.00' },
    { account: '635', side: 'credit', amount: '2100.00' },
  ],
})));
await step('a year of coding and GST returns; this takes a few minutes', () => periods(lines));
await step('the last postings', () => cli('outbox deliver'));
