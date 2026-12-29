import { mock } from 'node:test';
import { newZealand } from '../../src/countries/nz/index.ts';
import { keep, shortest, testDatabase, type Basis, type Reached } from './books.ts';
import { madeUp, withBankSteps, withHeldSteps } from './steps.ts';

const [seeds = 20, count = 100, first = 1] = process.argv.slice(2, 5).map(Number);
const basis = (process.argv[5] ?? 'payments') as Basis;
if (!['payments', 'invoice'].includes(basis)) throw new Error('give the basis as payments or invoice');
if (basis === 'invoice') mock.method(newZealand.tax, 'checkSettings', () => undefined);
if (![seeds, count, first].every((given) => Number.isInteger(given) && given > 0)) {
  throw new Error('give the seeds, the steps and the first seed as whole numbers above zero');
}
const { server, drop } = await testDatabase();
const reached: Reached = new Map();
let failed = 0;
try {
  for (let seed = first; seed < first + seeds; seed += 1) {
    const steps = withHeldSteps(seed, withBankSteps(seed, madeUp(seed, count)));
    try {
      await keep(server, steps, reached, basis);
    } catch (error) {
      failed += 1;
      console.log(`seed ${seed} stopped: ${String(error).slice(0, 2000)}`);
      const found = await shortest(server, steps, basis);
      console.log(`seed ${seed} fails: ${found?.error.message}\n${JSON.stringify(found?.steps)}`);
    }
    if ((seed - first + 1) % 10 === 0) console.log(`done to seed ${seed}, ${failed} failed`);
  }
} finally {
  await drop();
}
console.log(`${seeds} seeds of ${count} steps, ${failed} failed, reached: ${JSON.stringify([...reached])}`);
process.exitCode = failed ? 1 : 0;
