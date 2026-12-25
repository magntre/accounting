import { afterNextRender, Component, effect, inject, Injector } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, skip } from 'rxjs';
import { focusHeading } from './focus.ts';
import { NoticeComponent } from './notice.component.ts';
import { SESSION } from './services.ts';
import { unopened } from './unopened.ts';

@Component({
  selector: 'app-root',
  imports: [NoticeComponent, RouterOutlet],
  template: `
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
  readonly #router = inject(Router);
  protected readonly unopenedUrl = toSignal(unopened(this.#router.events));

  constructor() {
    const injector = inject(Injector);
    this.#router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        skip(1),
        takeUntilDestroyed(),
      )
      .subscribe(() => afterNextRender(focusHeading, { injector }));
    effect(() => {
      const state = this.session.state();
      if (state.kind === 'signed-out' && state.ended) void this.#router.navigateByUrl('/signin');
    });
  }

  protected open(url: string): void {
    location.assign(location.origin + url);
  }

  protected reload(): void {
    location.reload();
  }
}
