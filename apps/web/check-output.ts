import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { problemsIn } from './src/output-rules.ts';

const [folder = ''] = process.argv.slice(2);
const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(html|css|svg)$/.test(name));
const problems = files.flatMap((name) => problemsIn(name, readFileSync(join(folder, name), 'utf8')));
if (!files.includes('index.html')) problems.push('index.html is missing');
for (const problem of problems) console.error(problem);
process.exitCode = problems.length === 0 ? 0 : 1;
