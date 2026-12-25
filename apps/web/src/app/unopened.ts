import { NavigationCancel, NavigationEnd, NavigationError, NavigationStart, type Event } from '@angular/router';
import { distinctUntilChanged, filter, map, of, switchMap, timer, type Observable } from 'rxjs';

export function unopened(events: Observable<Event>): Observable<string | undefined> {
  return events.pipe(
    filter((event) => event instanceof NavigationStart || event instanceof NavigationError || event instanceof NavigationEnd),
    map((event) => (event instanceof NavigationError ? event.url : undefined)),
  );
}

export const slowAfter = 500;

export function opening(events: Observable<Event>, after = slowAfter): Observable<boolean> {
  return events.pipe(
    filter((event) => event instanceof NavigationStart || event instanceof NavigationEnd || event instanceof NavigationCancel || event instanceof NavigationError),
    switchMap((event) => (event instanceof NavigationStart ? timer(after).pipe(map(() => true)) : of(false))),
    distinctUntilChanged(),
  );
}
