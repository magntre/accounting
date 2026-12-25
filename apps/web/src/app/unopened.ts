import { NavigationEnd, NavigationError, NavigationStart, type Event } from '@angular/router';
import { filter, map, type Observable } from 'rxjs';

export function unopened(events: Observable<Event>): Observable<string | undefined> {
  return events.pipe(
    filter((event) => event instanceof NavigationStart || event instanceof NavigationError || event instanceof NavigationEnd),
    map((event) => (event instanceof NavigationError ? event.url : undefined)),
  );
}
