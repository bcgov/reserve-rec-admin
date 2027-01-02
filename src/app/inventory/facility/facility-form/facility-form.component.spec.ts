import { ComponentFixture, TestBed } from '@angular/core/testing';

import { FacilityFormComponent } from './facility-form.component';
import { ConfigService } from '../../../services/config.service';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideToastr } from 'ngx-toastr';
import { provideRouter } from '@angular/router';
import { CollectionService } from '../../../services/collection.service';
import { PermissionsService } from '../../../services/permissions.service';

describe('FacilityFormComponent duplicate display name (#392)', () => {
  let component: FacilityFormComponent;
  let fixture: ComponentFixture<FacilityFormComponent>;

  // The validator sits on the form group, so the error lands on form.errors,
  // not on the displayName control.
  function setName(name: string) {
    component.form.get('displayName').setValue(name);
    component.form.updateValueAndValidity();
    return component.form.errors || {};
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FacilityFormComponent],
      providers: [
        ConfigService,
        provideHttpClient(),
        provideHttpClientTesting(),
        provideToastr(),
        provideRouter([])
      ]
    })
    .compileComponents();

    fixture = TestBed.createComponent(FacilityFormComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    component['siblingFacilityNames'] = new Set(['cheakamus', 'diamond head']);
  });

  it('flags a name already used in the park, ignoring case and padding', () => {
    expect(setName('Cheakamus').duplicateDisplayName).toBe(true);
    expect(setName('  CHEAKAMUS  ').duplicateDisplayName).toBe(true);
  });

  it('allows a name not used in the park', () => {
    expect(setName('Cheakamus North').duplicateDisplayName).toBeUndefined();
  });

  it('allows a facility to keep its own name while editing', () => {
    component.facility = { facilityId: 1, displayName: 'Cheakamus' };
    expect(setName('Cheakamus').duplicateDisplayName).toBeUndefined();
  });

  it('blocks submit when the sibling names could not be loaded', () => {
    component['siblingFacilityNames'] = null;
    expect(setName('Cheakamus North').displayNameCheckUnavailable).toBe(true);
    expect(component.form.valid).toBe(false);
  });

  it('tells the user why submit is blocked when the sibling names could not be loaded', () => {
    component['siblingFacilityNames'] = null;
    setName('Cheakamus North');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("Couldn't check whether this name is already used in this park");
  });
});

describe('FacilityFormComponent ORCS input', () => {
  async function renderOrcsAs(permissions) {
    await TestBed.configureTestingModule({
      imports: [FacilityFormComponent],
      providers: [
        ConfigService,
        provideHttpClient(),
        provideHttpClientTesting(),
        provideToastr(),
        provideRouter([])
      ]
    })
    .compileComponents();
    TestBed.inject(PermissionsService).permissions.set(permissions);
    const fixture = TestBed.createComponent(FacilityFormComponent);
    fixture.detectChanges();
    return fixture.componentInstance.form.get('orcs');
  }

  it('is locked for users who are not superadmin', async () => {
    expect((await renderOrcsAs({ bcparks_1: 'staff' })).disabled).toBe(true);
  });

  it('is editable for superadmins', async () => {
    expect((await renderOrcsAs({ superadmin: 'superadmin' })).enabled).toBe(true);
  });
});

describe('FacilityFormComponent default location (#548)', () => {
  const message = 'please update the coordinates';

  async function render(isCreating: boolean) {
    await TestBed.configureTestingModule({
      imports: [FacilityFormComponent],
      providers: [
        ConfigService,
        provideHttpClient(),
        provideHttpClientTesting(),
        provideToastr(),
        provideRouter([]),
        // The create page's park picker loads its list as soon as it renders
        { provide: CollectionService, useValue: { getAllCollections: async () => ({ items: [] }) } }
      ]
    })
    .compileComponents();
    const fixture = TestBed.createComponent(FacilityFormComponent);
    fixture.componentRef.setInput('isCreating', isCreating);
    fixture.detectChanges();
    return fixture;
  }

  it('says the location has to change before anything is touched, until it does', async () => {
    const fixture = await render(true);
    expect(fixture.componentInstance.form.hasError('defaultCoordinates')).toBe(true);
    expect(fixture.nativeElement.textContent).toContain(message);

    fixture.componentInstance.updateLocationGeospatial([{ coordinates: [-122.94, 49.37] }]);
    fixture.detectChanges();
    expect(fixture.componentInstance.form.hasError('defaultCoordinates')).toBe(false);
    expect(fixture.nativeElement.textContent).not.toContain(message);
  });

  it('does not show the message when editing a facility', async () => {
    const fixture = await render(false);
    expect(fixture.nativeElement.textContent).not.toContain(message);
  });
});
