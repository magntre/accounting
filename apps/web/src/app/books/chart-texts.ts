import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { ApiError } from '../api.ts';
import type { Imported } from './books-api.ts';
import { describe, fileProblem, type Words } from './file-texts.ts';

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? '' : 's'}`;

export const changes = ({ added, renamed }: Imported) => added + renamed;

export const summary = ({ added, renamed, unchanged }: Imported) => `${count(added, 'new account')}, ${renamed} renamed, ${unchanged} unchanged.`;

export const listCaption = (accounts: number) => `${count(accounts, 'account')}, by code`;

export const importLabel = (result: Imported) => `Import ${count(changes(result), 'account')}`;

const words: Words = {
  bad_code: 'Use 1 to 20 letters, digits, dots or hyphens.',
  repeated_code: 'This code is in the file twice.',
  bad_name: 'Give a name of 1 to 100 characters.',
  bad_type: 'Use asset, liability, equity, income or expense.',
  type_changed: 'This account already has another type, and a type cannot change.',
  bad_header: 'The first row must be code,name,type.',
};

export const rowProblem = (detail: ErrorDetail) => describe(detail, words);

export const problem = (step: 'check' | 'import', error: ApiError) =>
  fileProblem(error, step === 'import', { done: 'imported', unsure: 'We could not tell whether the chart was imported. Look at the list, then check the file again.' });
