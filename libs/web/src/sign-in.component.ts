import { Component, ElementRef, inject, input, resource, signal, viewChild } from '@angular/core';
import { ApiError } from './api.ts';
import { signInProblem } from './messages.ts';
import { providerByEnter } from './provider-by-enter.ts';
import { NoticeComponent } from './notice.component.ts';
import { API, SESSION } from './services.ts';

@Component({
  selector: 'app-sign-in',
  imports: [NoticeComponent],
  host: { '(window:pageshow)': 'busy.set(false)' },
  template: `
    <main class="narrow">
      <strong>{{ app() }}</strong>
      <div class="sheet">
        <h1 tabindex="-1">Sign in</h1>
        @let now = session.state();
        @if (now.kind === 'signed-out' && now.ended) {
          <app-notice>You have been signed out. Sign in again to carry on.</app-notice>
        }
        @if (problem(); as code) {
          <app-notice wrong>
            {{ text(code) }}
            @if (reference()) {
              Reference: {{ reference() }}
            }
          </app-notice>
        } @else if (error(); as code) {
          <app-notice wrong>{{ text(code) }}</app-notice>
        }
        @if (providers.isLoading()) {
          <p role="status">Loading…</p>
        } @else if (providers.error()) {
          <app-notice wrong>We could not load the ways to sign in.</app-notice>
          <button type="button" (click)="providers.reload()">Try again</button>
        } @else if (providers.value()?.length === 0) {
          <p>No sign-in provider is set up. Ask whoever runs this app.</p>
        } @else {
          <label>
            One-time code (first time only)
            <input #code type="text" autocomplete="one-time-code" spellcheck="false" (keydown.enter)="enter($event, code.value)" />
          </label>
          @for (provider of providers.value(); track provider.name) {
            <button #choice class="go" type="button" [disabled]="busy()" (click)="start(provider.name, code.value)">Sign in with {{ provider.label }}</button>
          }
        }
      </div>
    </main>
  `,
  styles: `
    .sheet {
      display: flex;
      flex-direction: column;
      gap: var(--s3);
    }
  `,
})
export class SignInComponent {
  readonly app = input.required<string>();
  readonly error = input<string>();
  readonly page = input<string>();
  protected readonly session = inject(SESSION);
  private readonly firstChoice = viewChild<ElementRef<HTMLButtonElement>>('choice');
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | undefined>(undefined);
  protected readonly reference = signal('');
  protected readonly text = signInProblem;
  readonly #api = inject(API);
  protected readonly providers = resource({ loader: () => this.#api.providers() });

  protected enter(event: Event, code: string): void {
    event.preventDefault();
    if (this.busy()) return;
    const only = providerByEnter(this.providers.value());
    if (only) void this.start(only.name, code);
    else this.firstChoice()?.nativeElement.focus();
  }

  protected async start(provider: string, code: string): Promise<void> {
    this.busy.set(true);
    this.problem.set(undefined);
    try {
      location.assign(await this.#api.startSignIn(provider, code.trim(), this.page()));
    } catch (error) {
      this.problem.set(error instanceof ApiError ? error.code : 'unknown');
      this.reference.set(error instanceof ApiError ? error.requestId : '');
      this.busy.set(false);
    }
  }
}
