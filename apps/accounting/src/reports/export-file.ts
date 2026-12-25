import { rm, writeFile } from 'node:fs/promises';

export async function writeNewFile(path: string, chunks: AsyncIterable<Buffer>, signal: AbortSignal): Promise<'written' | 'exists'> {
  try {
    await writeFile(path, chunks, { flag: 'wx', mode: 0o600, flush: true, signal });
    return 'written';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'exists';
    await rm(path, { force: true });
    throw error;
  }
}
