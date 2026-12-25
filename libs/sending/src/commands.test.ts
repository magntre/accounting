import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exit, runner, type App } from './commands.ts';

const unused = () => assert.fail('not to touch the database');
const run = runner({
  name: 'example',
  prefix: 'EXAMPLE',
  insecure: 'EXAMPLE_INSECURE',
  migratorSettings: unused,
  serverSettings: unused,
  loadMigrations: unused,
  migrate: unused,
  judge: unused,
  pages: { title: 'People', column: 'Number', missing: 'Not given', list: unused },
} satisfies App);

async function ran(argv: string[]) {
  const lines: string[] = [];
  const status = await run(argv, {}, { say: unused, warn: (line) => void lines.push(line) }, unused);
  return { status, text: lines.join('\n') };
}

const usage = `usage: example migrate | check | listen | serve
       example users add --tenant TENANT --by BY --provider PROVIDER --name NAME
       example users code --tenant TENANT --by BY --user USER
       example users unlink --tenant TENANT --by BY --user USER
       example users disable --tenant TENANT --by BY --user USER
       example users list --tenant TENANT`;

test('a command that is unknown, lacks an option or has one too many prints the usage', async () => {
  for (const argv of [
    [],
    ['users'],
    ['users', 'remove'],
    ['users', 'add', '--tenant', 't', '--by', 'b', '--name', 'n'],
    ['users', 'list', '--tenant', 't', '--by', 'b'],
    ['users', 'list', '--tenant', 't', 'more'],
  ]) {
    assert.deepEqual(await ran(argv), { status: exit.refusedInput, text: usage }, argv.join(' '));
  }
});
