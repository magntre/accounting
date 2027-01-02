import { open, rm } from 'node:fs/promises';

export type Write = (chunks: AsyncIterable<Buffer>) => Promise<void>;

export async function writeNewFile(path: string, signal: AbortSignal, fill: (write: Write) => Promise<void>): Promise<'written' | 'exists'> {
  let file;
  try {
    file = await open(path, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return 'exists';
    throw error;
  }
  try {
    await fill(async (chunks) => {
      await file.writeFile(chunks, { signal });
      await file.sync();
    });
    return 'written';
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  } finally {
    await file.close();
  }
}
