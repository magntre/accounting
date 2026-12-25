import { APP_BASE_HREF } from '@angular/common';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { AppComponent } from './app/app.component.ts';
import { routes } from './app/routes.ts';

bootstrapApplication(AppComponent, {
  providers: [
    provideRouter(routes, withComponentInputBinding()),
    { provide: APP_BASE_HREF, useValue: '/' },
  ],
}).catch((error: unknown) => console.error(error));
