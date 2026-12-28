import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { ApiError } from './api.ts';
import { isWithin } from '../../../../libs/web/src/is-within.ts';
import { MenuBarComponent } from '../../../../libs/web/src/menu-bar.component.ts';
import { listedAt, sectionAt, visibleMenu } from './menu.ts';
import { NoticeComponent } from '../../../../libs/web/src/notice.component.ts';
import { PageStylesComponent } from './page-styles.component.ts';
import { SESSION } from './services.ts';
import { RefusedCodesComponent } from './settings/refused-codes.component.ts';

@Component({
  selector: 'app-shell',
  imports: [MenuBarComponent, NoticeComponent, RefusedCodesComponent, PageStylesComponent, RouterLink, RouterOutlet],
  template: `
    @let now = session.state();
    @if (now.kind === 'signed-in') {
      <app-page-styles />
      <a class="skip" href="#main" (click)="skip($event, main)">Skip to the page</a>
      <header class="page">
        <strong>{{ now.session.businessName ?? 'Accounting' }}</strong>
        <a class="who" routerLink="/account" [attr.aria-current]="within(url(), '/account') ? 'page' : null" title="Your account">{{ now.session.user.name }}</a>
        <button class="quiet" type="button" (click)="signOut()">Sign out</button>
      </header>
      <app-menu-bar class="page" [sections]="sections" [currentId]="section()?.id" [mark]="listed()" [url]="url()" />
      <main #main id="main" class="page" tabindex="-1">
        @if (signOutFailure(); as failure) {
          <app-notice wrong>
            You are still signed in. Try signing out again.
            @if (failure.requestId) {
              Reference: {{ failure.requestId }}
            }
          </app-notice>
        }
        <app-refused-codes class="no-print" />
        <router-outlet />
      </main>
    }
  `,
  styles: `
    .page {
      display: block;
      max-width: var(--page);
      margin: 0 auto;
      padding: 0 var(--s6);
    }
    header.page {
      display: flex;
      align-items: center;
      gap: var(--s4);
      min-height: var(--control);
      font-size: var(--label);
    }
    strong {
      min-width: 0;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    button {
      flex-shrink: 0;
      white-space: nowrap;
    }
    .who {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      min-height: var(--control);
      margin-left: auto;
      color: var(--ink-2);
      text-decoration-thickness: 1px;
      text-underline-offset: 3px;
    }
    .who[aria-current] {
      color: var(--ink);
      font-weight: var(--strong);
    }
    main.page {
      display: flex;
      flex-direction: column;
      gap: var(--s2);
      padding-top: var(--s2);
    }
    app-refused-codes:empty {
      display: none;
    }
    .skip {
      position: absolute;
      left: -200vw;
    }
    .skip:focus {
      left: var(--s3);
      background: var(--face);
    }
    @media (max-width: 700px) {
      app-menu-bar.page {
        padding: 0;
      }
      .page {
        padding: 0 var(--s3);
      }
    }
  `,
})
export class ShellComponent {
  protected readonly session = inject(SESSION);
  protected readonly signOutFailure = signal<{ requestId: string } | undefined>(undefined);
  protected readonly sections = visibleMenu(() => true);
  protected readonly within = isWithin;
  readonly #router = inject(Router);
  protected readonly url = toSignal(
    this.#router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.#router.url },
  );
  protected readonly section = computed(() => sectionAt(this.url(), this.sections));
  protected readonly listed = computed(() => listedAt(this.url()));

  protected skip(event: Event, main: HTMLElement): void {
    event.preventDefault();
    main.focus();
  }

  protected async signOut(): Promise<void> {
    this.signOutFailure.set(undefined);
    try {
      await this.session.signOut();
    } catch (error) {
      this.signOutFailure.set({ requestId: error instanceof ApiError ? error.requestId : '' });
      return;
    }
    await this.#router.navigateByUrl('/signin');
  }
}
