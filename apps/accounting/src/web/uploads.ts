import { SetMetadata } from '@nestjs/common';
import { maxUploadBytes } from '../../../../libs/api/src/routes.ts';
import { steadyBytes } from '../../../../libs/signin/src/web/bodies.ts';
import { allow } from '../../../../libs/signin/src/web/host.ts';
import type { Database } from '../database/database.ts';
import { usedBytes } from '../files/store.ts';
import { refused } from '../refusal.ts';
import { ApiError, rejected } from './errors.ts';
import type { Response } from './response.ts';
import type { SignedInRequest } from './session.controller.ts';

export const fileTypes = ['application/pdf', 'image/jpeg', 'image/png'];

export const takesFileKey = 'accounting:takes-file';
export const TakesFile = () => SetMetadata(takesFileKey, true);
export const takesEntriesKey = 'accounting:takes-entries';
export const TakesEntries = () => SetMetadata(takesEntriesKey, true);

const pace = { bytesPerSecond: 64 * 1024, graceSeconds: 10 };
const spareSeconds = 5;
const pairingSeconds = 30;
const secondsFor = (bytes: number) => pace.graceSeconds + spareSeconds + Math.ceil(bytes / pace.bytesPerSecond);

export const longestUploadSeconds = secondsFor(maxUploadBytes);

export function places(most: number, mostEach: number) {
  const held = new Map<string, number>();
  let all = 0;
  return (who: string): (() => void) | undefined => {
    const mine = held.get(who) ?? 0;
    const takesTheLast = mine > 0 && all >= most - 1;
    if (all >= most || mine >= mostEach || takesTheLast) return undefined;
    all += 1;
    held.set(who, mine + 1);
    return () => {
      all -= 1;
      const left = held.get(who)! - 1;
      if (left) held.set(who, left);
      else held.delete(who);
    };
  };
}

export const fileRefused = (code: string) => rejected(refused({ code, message: code }));

const placeKey = Symbol('upload place');
type Placed = SignedInRequest & { [placeKey]?: () => void };

export const leavePlace = (request: SignedInRequest) => (request as Placed)[placeKey]?.();

const typeOf = (request: SignedInRequest) => request.headers['content-type']?.split(';')[0]!.trim().toLowerCase() ?? '';

export function takesNoFile(request: SignedInRequest): void {
  if (fileTypes.includes(typeOf(request))) throw new ApiError('unsupported_media_type');
}

export class Uploads {
  #database: Database;
  #quota: number;
  #place = places(4, 2);
  #pairing = places(2, 1);
  #largestEntries: number;

  constructor(database: Database, quota: number, largestEntries: number) {
    this.#database = database;
    this.#quota = quota;
    this.#largestEntries = largestEntries;
  }

  async receiveEntries(request: SignedInRequest, response: Response, tenant: string): Promise<void> {
    if (typeOf(request) !== 'text/csv' || request.headers['content-encoding']) throw new ApiError('unsupported_media_type');
    const length = Number(request.headers['content-length'] ?? NaN);
    if (!Number.isInteger(length) || length < 0) throw new ApiError('bad_request');
    if (length > this.#largestEntries) throw new ApiError('too_large');
    const free = this.#pairing(tenant);
    if (!free) {
      response.setHeader('Retry-After', pairingSeconds);
      throw new ApiError('too_many_requests');
    }
    try {
      allow(request, response, secondsFor(length) * 1000);
      Object.assign(request, { body: await steadyBytes(request, length, pace), [placeKey]: free });
    } catch (error) {
      free();
      throw error;
    }
  }

  async receive(request: SignedInRequest, response: Response, tenant: string): Promise<void> {
    if (!fileTypes.includes(typeOf(request)) || request.headers['content-encoding']) throw new ApiError('unsupported_media_type');
    const length = Number(request.headers['content-length'] ?? NaN);
    if (!Number.isInteger(length) || length < 0) throw new ApiError('bad_request');
    if (!length) throw fileRefused('file_empty');
    if (length > maxUploadBytes) throw new ApiError('too_large');
    const free = this.#place(tenant);
    if (!free) {
      response.setHeader('Retry-After', spareSeconds);
      throw new ApiError('too_many_requests');
    }
    try {
      if ((await usedBytes(this.#database, tenant)) + length > this.#quota) throw fileRefused('file_quota');
      allow(request, response, secondsFor(length) * 1000);
      Object.assign(request, { body: await steadyBytes(request, length, pace), [placeKey]: free });
    } catch (error) {
      free();
      throw error;
    }
  }
}
