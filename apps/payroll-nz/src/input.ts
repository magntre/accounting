export class UnreadableInput extends Error {}

const mostBytes = 1024 * 1024;

export async function readInput(chunks: AsyncIterable<Buffer>): Promise<string> {
  const read: Buffer[] = [];
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > mostBytes) throw new UnreadableInput('the input is larger than 1 MiB');
    read.push(chunk);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(read));
  } catch {
    throw new UnreadableInput('the input is not UTF-8 text');
  }
}
