import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { routes } from './app-routing.module';
import { AuthService } from './services/auth.service';
import { PermissionsService } from './services/permissions.service';
import { ConfigService } from './services/config.service';
import { LoadingService } from './services/loading.service';
import { LoggerService } from './services/logger.service';
import { ToastService } from './services/toast.service';
import { provideHttpClient } from '@angular/common/http';

describe('app routes', () => {
  it('pass the router config validation', () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    expect(() => TestBed.inject(Router)).not.toThrow();
  });

  // #515: staff can't call the customer search, so every Customers page is closed to them.
  describe('customers', () => {
    const open = async (url: string, permissions: Record<string, string>) => {
      const stub = (route: any): any => ({
        ...route,
        ...(route.loadComponent && { loadComponent: undefined, children: route.children?.map(stub) ?? [] }),
      });
      TestBed.configureTestingModule({
        providers: [
          provideRouter(routes.filter((r) => ['customers', 'unauthorized'].includes(r.path ?? '')).map(stub)),
          provideHttpClient(),
          { provide: AuthService, useValue: { session: () => ({ tokens: {} }) } },
          ...[ConfigService, LoadingService, LoggerService, ToastService]
            .map((provide) => ({ provide, useValue: {} })),
        ],
      });
      TestBed.inject(PermissionsService).permissions.set(permissions);
      const router = TestBed.inject(Router);
      await router.navigateByUrl(url);
      return router.url;
    };

    it.each(['/customers', '/customers/sub-1', '/customers/sub-1/edit'])('sends staff from %s to unauthorized', async (url) => {
      expect(await open(url, { bcparks_15: 'staff' })).toBe('/unauthorized');
    });

    it.each(['/customers', '/customers/sub-1', '/customers/sub-1/edit'])('lets a superadmin open %s', async (url) => {
      expect(await open(url, { superadmin: 'superadmin' })).toBe(url);
    });
  });
});
