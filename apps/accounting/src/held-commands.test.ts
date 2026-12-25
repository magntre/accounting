import assert from 'node:assert/strict';
import test from 'node:test';
import { exit } from './command.ts';
import type { Host } from './command.ts';
import { heldCommands } from './held-commands.ts';
import type { Database } from './database/database.ts';
import { judgeNote } from './invoices/held.ts';

async function held(verb: string, answer: unknown) {
  const lines: string[] = [];
  const database = { withTenant: async () => answer } as unknown as Database;
  const output = { say: (line: string) => lines.push(line), warn: (line: string) => lines.push(line) };
  const values = { tenant: 't', invoice: 'i', note: 'n' };
  const code = await heldCommands[`held ${verb}`]!.act({ database }, values, output, {} as Host, {});
  return [code, lines.join()] as const;
}

test('the held commands say what happened, and fail when nothing was taken', async () => {
  for (const [verb, answer, code, said] of [
    ['list', [], exit.done, /nothing is held/],
    ['list', [{ invoiceId: 'i1', number: 'INV-1', total: '1.00' }], exit.done, /"invoice":"i1","number":"INV-1"/],
    ['release', { outcome: 'ACCEPTED' }, exit.done, /released/],
    ['release', { outcome: 'HELD', reason: 'CHANGED' }, exit.refusedByCheck, /still held: CHANGED/],
    ['release', { outcome: 'STALE' }, exit.refusedByCheck, /newer delivery/],
    ['dismiss', true, exit.done, /dismissed/],
  ] as const) {
    const [exited, lines] = await held(verb, answer);
    assert.equal(exited, code, verb);
    assert.match(lines, said);
  }
});

test('a note is 1 to 500 characters on one line', () => {
  assert.equal(judgeNote('x'.repeat(500)), undefined);
  for (const note of ['', 'x'.repeat(501), 'two\nlines', 'bell\u0007']) assert.ok(judgeNote(note), JSON.stringify(note));
});
