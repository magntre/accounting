import { Component, DestroyRef, effect, inject, Injector } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map, pairwise } from 'rxjs';
import { ANNOUNCER } from './announcer.ts';
import { returnFocusToButtons } from './focus-return.ts';
import { focusAfterNavigation } from './focus.ts';
import { NoticeComponent } from './notice.component.ts';
import { SESSION } from './services.ts';
import { opening, unopened } from './unopened.ts';

@Component({
  selector: 'app-root',
  imports: [NoticeComponent, RouterOutlet],
  template: `
    <div class="opening" role="status">
      @if (slow()) {
        <span>Loading…</span>
      }
    </div>
    <div class="said" role="status" data-announcer>{{ said() }}</div>
    @if (unopenedUrl(); as url) {
      <div class="unopened">
        <app-notice wrong>That page could not be loaded.</app-notice>
        <button type="button" (click)="open(url)">Try again</button>
      </div>
    }
    @let now = session.state();
    @if (now.kind === 'failed') {
      <main class="narrow">
        <div class="sheet">
          <h1 tabindex="-1">We could not load the app</h1>
          <app-notice wrong>
            The app is not answering.
            @if (now.error.requestId) {
              Reference: {{ now.error.requestId }}
            }
          </app-notice>
        </div>
        @if (now.error.retryable) {
          <button class="go" type="button" (click)="reload()">Try again</button>
        }
      </main>
    } @else {
      @if (now.kind === 'loading') {
        <p class="narrow" role="status">Loading…</p>
      }
      <router-outlet />
    }
  `,
  styles: `
    .said {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .opening {
      position: fixed;
      inset: var(--s2) 0 auto;
      z-index: 10;
      display: flex;
      justify-content: center;
      pointer-events: none;
    }
    .opening span {
      padding: var(--s1) var(--s4);
      border: 1px solid var(--rim);
      border-radius: 5px;
      background: var(--face);
    }
    app-notice {
      align-self: stretch;
    }
    .unopened {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--s2);
      max-width: var(--page);
      margin: var(--s3) auto;
      padding: 0 var(--s6);
    }
  `,
})
export class AppComponent {
  protected readonly session = inject(SESSION);
  readonly #announcer = inject(ANNOUNCER);
  protected readonly said = this.#announcer.words;
  readonly #router = inject(Router);
  protected readonly unopenedUrl = toSignal(unopened(this.#router.events));
  protected readonly slow = toSignal(opening(this.#router.events));

  constructor() {
    const injector = inject(Injector);
    inject(DestroyRef).onDestroy(returnFocusToButtons(document));
    this.#router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        map((event) => new URL(event.urlAfterRedirects, location.origin).pathname),
        pairwise(),
        takeUntilDestroyed(),
      )
      .subscribe(([from, to]) => focusAfterNavigation(from !== to, injector));
    effect(() => {
      const state = this.session.state();
      if (state.kind !== 'signed-out') return;
      this.#announcer.clear();
      if (state.ended) void this.#router.navigateByUrl('/signin');
    });
  }

  protected open(url: string): void {
    location.assign(location.origin + url);
  }

  protected reload(): void {
    location.reload();
  }
}
