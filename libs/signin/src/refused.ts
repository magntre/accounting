export type Refused = { refused: { code: string; message: string }[]; more: number };

export function refused(code: string, message: string): Refused {
  return { refused: [{ code, message }], more: 0 };
}
