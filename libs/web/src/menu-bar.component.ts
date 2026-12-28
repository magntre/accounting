import { Component, computed, inject, input } from '@angular/core';
import { isActive, Router, RouterLink } from '@angular/router';
import { ScrollRowDirective } from './scroll-row.directive.ts';
import type { Section } from './sections.ts';

@Component({
  selector: 'app-menu-bar',
  imports: [RouterLink, ScrollRowDirective],
  template: `
    <nav aria-label="Sections">
      <ul class="sections">
        @for (section of sections(); track section.id) {
          <li>
            <a
              [attr.data-section]="section.id"
              [routerLink]="'/' + section.pages[0]?.path"
              [attr.aria-current]="section.id === currentId() ? 'true' : null"
            >
              {{ section.label }}
            </a>
          </li>
        }
      </ul>
    </nav>
    @if (current(); as section) {
      <nav class="sub" [attr.aria-label]="section.label" [attr.data-section]="section.id">
        <ul appScrollRow>
          @for (page of pages(); track page.path) {
            <li>
              @let here = page.here();
              <a [routerLink]="'/' + page.path" [class.current]="here" [attr.aria-current]="here ? 'page' : null" [class.marked]="page.path === mark()">{{ page.label }}</a>
            </li>
          }
        </ul>
      </nav>
    }
  `,
  styles: `
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    a {
      display: flex;
      align-items: center;
      color: inherit;
      text-decoration: none;
    }
    .sections {
      display: grid;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: column;
      background: var(--face);
    }
    .sections a {
      position: relative;
      height: var(--menu);
      padding: 0 var(--s2) 0 var(--s4);
      font-weight: var(--strong);
    }
    .sections a::before {
      content: '';
      position: absolute;
      inset: 0 auto 0 0;
      width: var(--menu-bar);
      background: var(--section);
      transform: scaleX(0);
      transform-origin: left;
      transition: transform var(--move) ease-out;
    }
    .sections a:hover::before,
    .sections a:focus-visible::before,
    .sections a[aria-current]::before {
      transform: none;
    }
    .sections a:active,
    .sections a[aria-current] {
      background: var(--section-pale);
    }
    a:focus-visible {
      outline-offset: -3px;
    }
    .sub ul {
      --fade: linear-gradient(to right, transparent, #000 var(--before, 0px), #000 calc(100% - var(--after, 0px)), transparent);
      position: relative;
      display: flex;
      gap: var(--s4);
      overflow-x: auto;
      -webkit-mask-image: var(--fade);
      mask-image: var(--fade);
    }
    .sub a {
      height: var(--sub);
      border-bottom: var(--mark) solid transparent;
      color: var(--ink-2);
      white-space: nowrap;
    }
    .sub a:hover {
      border-bottom-color: var(--rim);
      color: var(--ink);
    }
    .sub a.current,
    .sub a.marked {
      border-bottom-color: var(--section);
      color: var(--ink);
      font-weight: var(--strong);
    }
    @media (max-width: 900px) {
      .sections {
        grid-auto-flow: row;
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
      .sections a {
        padding: 0 2px 0 var(--s3);
      }
    }
    @media (max-width: 360px) {
      .sections a {
        padding-left: var(--s2);
      }
    }
    @media (max-width: 700px) {
      .sub ul {
        padding: 0 var(--s3);
      }
    }
  `,
})
export class MenuBarComponent {
  readonly sections = input.required<readonly Section[]>();
  readonly currentId = input<string>();
  readonly mark = input<string>();
  readonly #router = inject(Router);
  protected readonly current = computed(() => this.sections().find((section) => section.id === this.currentId()));
  protected readonly pages = computed(() => (this.current()?.pages ?? []).map((page) => ({ ...page, here: isActive('/' + page.path, this.#router) })));
}
