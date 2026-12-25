import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { needlesOf, sweep } from './secret-search.ts';

const [secrets, destination, ...sources] = process.argv.slice(2);
if (secrets === undefined || destination === undefined || sources.length === 0) {
  console.error('usage: sweep.ts <secrets directory> <destination> <source directory>...');
  process.exit(2);
}

const needles = readdirSync(secrets).flatMap((file) => needlesOf(readFileSync(join(secrets, file), 'utf8')));
if (needles.length === 0) {
  console.error('nothing kept: the run made no secrets to search for');
  process.exit(1);
}
const { refused } = sweep(sources, needles, destination);
if (refused.length > 0) {
  console.error(`not kept, a secret was found or the file could not be searched: ${refused.length} file(s)`);
  for (const name of refused) {
    console.error(needles.some((needle) => name.includes(needle.toString())) ? '  (a name that holds a secret)' : `  ${name}`);
  }
  process.exit(1);
}
