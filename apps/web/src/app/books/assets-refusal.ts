import type { ApiError } from '../api.ts';
import { referenced } from '../documents/draft-form-state.ts';
import { fileProblems, type AssetChoice } from './assets-file.ts';

export function sendProblems(error: ApiError, rows: readonly number[], choice: AssetChoice, unanswered: string): readonly string[] {
  const said = fileProblems(error.details, rows, choice);
  if (said.length) return [...said, 'Nothing was added.'];
  if (error.status === 403) return ['You are not allowed to change the register.'];
  const lost = unanswered && (error.status === 0 || error.status >= 500) ? unanswered : '';
  return [referenced(lost || (error.status === 0 ? 'The app is not answering. Check your connection.' : 'It was not saved.'), error)];
}
