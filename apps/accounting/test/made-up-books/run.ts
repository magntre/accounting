import { keep, shortest, testDatabase, type Reached } from './books.ts';
import { madeUp } from './steps.ts';

const [seeds = 20, count = 100, first = 1] = process.argv.slice(2).map(Number);
if (![seeds, count, first].every((given) => Number.isInteger(given) && given > 0)) {
  throw new Error('give the seeds, the steps and the first seed as whole numbers above zero');
}
const { server, drop } = await testDatabase();
const reached: Reached = new Map();
let failed = 0;
try {
  for (let seed = first; seed < first + seeds; seed += 1) {
    const steps = madeUp(seed, count);
    try {
      await keep(server, steps, reached);
    } catch {
      failed += 1;
      const found = await shortest(server, steps);
      console.log(`seed ${seed} fails: ${found?.error.message}\n${JSON.stringify(found?.steps)}`);
    }
    if ((seed - first + 1) % 10 === 0) console.log(`done to seed ${seed}, ${failed} failed`);
  }
} finally {
  await drop();
}
console.log(`${seeds} seeds of ${count} steps, ${failed} failed, reached: ${JSON.stringify([...reached])}`);
process.exitCode = failed ? 1 : 0;
