import { InjectionToken, signal } from '@angular/core';

export class Announcer {
  readonly #words = signal('');
  readonly words = this.#words.asReadonly();
  #waiting: string[] = [];
  #speak: ReturnType<typeof setTimeout> | undefined;
  #clear: ReturnType<typeof setTimeout> | undefined;

  say(words: string): void {
    const text = words.replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (!this.#waiting.length) {
      clearTimeout(this.#clear);
      setTimeout(() => this.#words.set(''));
      this.#speak = setTimeout(() => {
        this.#words.set(this.#waiting.join(' '));
        this.#waiting = [];
        this.#clear = setTimeout(() => this.#words.set(''), 5000);
      }, 100);
    }
    this.#waiting.push(text);
  }

  clear(): void {
    clearTimeout(this.#speak);
    clearTimeout(this.#clear);
    this.#waiting = [];
    this.#words.set('');
  }
}

export const ANNOUNCER = new InjectionToken<Announcer>('announcer', { providedIn: 'root', factory: () => new Announcer() });

export function found(count: number, more: boolean, one: string, many: string): string {
  if (more) return `The first ${count} ${many}`;
  return `${count} ${count === 1 ? one : many}`;
}
