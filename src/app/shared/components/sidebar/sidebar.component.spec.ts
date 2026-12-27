import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { SidebarComponent } from './sidebar.component';
import { AuthService } from '../../../services/auth.service';
import { ConfigService } from '../../../services/config.service';
import { LoadingService } from '../../../services/loading.service';
import { LoggerService } from '../../../services/logger.service';
import { PermissionsService } from '../../../services/permissions.service';
import { ToastService } from '../../../services/toast.service';

describe('SidebarComponent', () => {
  const menuFor = (permissions: Record<string, string>): string => {
    TestBed.configureTestingModule({
      imports: [SidebarComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        { provide: AuthService, useValue: { user: signal({}), logout: jest.fn() } },
        ...[ConfigService, LoadingService, LoggerService, ToastService]
          .map((provide) => ({ provide, useValue: {} })),
      ],
    });
    TestBed.inject(PermissionsService).permissions.set(permissions);
    const fixture = TestBed.createComponent(SidebarComponent);
    fixture.detectChanges();
    return fixture.nativeElement.textContent;
  };

  // #515: staff can't call the customer search behind this page.
  it('hides Customers from staff but keeps their other pages', () => {
    const menu = menuFor({ bcparks_15: 'staff' });

    expect(menu).toContain('Sales');
    expect(menu).not.toContain('Customers');
  });

  it('shows Customers to a superadmin', () => {
    expect(menuFor({ superadmin: 'superadmin' })).toContain('Customers');
  });
});
