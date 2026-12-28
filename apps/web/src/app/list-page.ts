export const listPage = 200;

export const pagesHolding = (index: number) => (Math.floor(index / listPage) + 1) * listPage;

export const reaching = (shown: number, index: number) => Math.max(shown, pagesHolding(index));

export const shownNote = (shown: number, all: number, counts: string) => `${shown} of ${all} shown. ${counts}`;
