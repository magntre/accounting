import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ApiError } from './api.ts';
import { NoticeComponent } from '../../../../libs/web/src/notice.component.ts';
import { SESSION } from './services.ts';

@Component({
  selector: 'app-shell',
  imports: [NoticeComponent, RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    @let now = session.state();
    @if (now.kind === 'signed-in') {
      <a class="skip" href="#main" (click)="skip($event, main)">Skip to the page</a>
      <header class="page">
        <strong>Payroll</strong>
        <nav aria-label="Pages">
          <a routerLink="/" routerLinkActive="current" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ paths: 'exact', queryParams: 'ignored', fragment: 'ignored', matrixParams: 'ignored' }">Hours</a>
          <a routerLink="/leave" routerLinkActive="current" ariaCurrentWhenActive="page">Leave</a>
          @if (now.session.permissions.includes('pay.read')) {
            <a routerLink="/pay-runs" routerLinkActive="current" ariaCurrentWhenActive="page">Pay runs</a>
          }
          <a routerLink="/people" routerLinkActive="current" ariaCurrentWhenActive="page">People</a>
        </nav>
        <span class="account">
          <span class="who">{{ now.session.user.name }}</span>
          <button class="quiet" type="button" (click)="signOut()">Sign out</button>
        </span>
      </header>
      <main #main id="main" class="page" tabindex="-1">
        @if (signOutFailure(); as failure) {
          <app-notice wrong>
            You are still signed in. Try signing out again.
            @if (failure.requestId) {
              Reference: {{ failure.requestId }}
            }
          </app-notice>
        }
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
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s4);
      min-height: var(--control);
      font-size: var(--label);
    }
    nav {
      display: flex;
      gap: var(--s4);
    }
    nav a,
    .who,
    header button {
      white-space: nowrap;
    }
    nav .current {
      font-weight: var(--strong);
    }
    .account {
      display: flex;
      align-items: center;
      gap: var(--s4);
      margin-left: auto;
    }
    .who {
      color: var(--ink-2);
    }
    main.page {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
      padding-top: var(--s2);
    }
    router-outlet {
      display: contents;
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
      .page {
        padding: 0 var(--s3);
      }
    }
  `,
})
export class ShellComponent {
  protected readonly session = inject(SESSION);
  protected readonly signOutFailure = signal<{ requestId: string } | undefined>(undefined);
  readonly #router = inject(Router);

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
