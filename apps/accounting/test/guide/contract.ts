import path from 'node:path';

type Place = { page: string; folder: string; files: Set<string>; inRepository: (file: string) => boolean };

const image = /\.(?:png|jpe?g|gif|webp)$/i;

const withoutCode = (text: string) =>
  text
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[`~]*[ \t]*(?=\n|(?![\s\S]))|(?![\s\S]))/gm, '')
    .replace(/(`+)[^`\n]+?\1/g, '');

function* links(text: string) {
  for (const [, bang, target] of text.matchAll(/(!?)\[[^\]\n]*\]\(\s*([^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g)) {
    yield { target: target!, embedded: bang === '!' };
  }
  for (const [, target] of text.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(\S+)/gm)) yield { target: target!, embedded: undefined };
}

function linkProblem(target: string, embedded: boolean | undefined, { page, folder, files, inRepository }: Place) {
  if (target.startsWith('#') || /^(?:https|mailto):/i.test(target)) return undefined;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) return `link ${target} must be relative, https or mailto`;
  const [location = ''] = target.split(/[#?]/);
  const resolved = path.posix.join(path.posix.dirname(page), location);
  if (files.has(resolved)) {
    const isImage = !resolved.endsWith('.md');
    return embedded === undefined || embedded === isImage ? undefined : `link ${target} leads to the wrong kind of file`;
  }
  const outside = path.posix.join(folder, resolved);
  if (embedded !== true && !outside.startsWith('..') && !image.test(outside) && inRepository(outside)) return undefined;
  return `link ${target} leads nowhere`;
}

export function pageProblems(text: string, place: Place): string[] {
  const problems: string[] = [];
  if (!/^# +\S/.test(text)) problems.push('must start with a "# Title" line');
  const prose = withoutCode(text);
  if (/<(?!https?:\/\/[^\s>]+>)[A-Za-z!/?]/.test(prose)) problems.push('must not contain raw HTML');
  for (const { target, embedded } of links(prose)) {
    const problem = linkProblem(target, embedded, place);
    if (problem) problems.push(problem);
  }
  return problems.map((problem) => `${place.page}: ${problem}`);
}
