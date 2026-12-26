import { APP_BASE_HREF } from '@angular/common';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { AppComponent } from '../../../libs/web/src/app.component.ts';
import { routes } from './app/routes.ts';
import { services } from './app/services.ts';

bootstrapApplication(AppComponent, {
  providers: [
    ...services,
    provideRouter(routes, withComponentInputBinding()),
    { provide: APP_BASE_HREF, useValue: '/' },
  ],
}).catch((error: unknown) => console.error(error));
