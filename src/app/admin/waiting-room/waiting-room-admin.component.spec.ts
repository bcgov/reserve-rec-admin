import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DateTime } from 'luxon';
import { EventEmitter } from '@angular/core';
import { BsModalService } from 'ngx-bootstrap/modal';
import { WaitingRoomAdminComponent } from './waiting-room-admin.component';
import { WaitingRoomAdminService } from '../../services/waiting-room-admin.service';
import { ToastService } from '../../services/toast.service';

describe('WaitingRoomAdminComponent Mode 2 activation', () => {
  let fixture: ComponentFixture<WaitingRoomAdminComponent>;
  let component: WaitingRoomAdminComponent;
  let wrService: any;
  let modalBody: string;
  let confirm: EventEmitter<void>;

  const HOUR = 3600 * 1000;
  // datetime-local value in Pacific (UTC-7), minute precision, for now + offsetMs
  const localValue = (offsetMs: number) =>
    DateTime.fromMillis(Date.now() + offsetMs, { zone: 'UTC-7' }).toFormat("yyyy-LL-dd'T'HH:mm");

  beforeEach(async () => {
    confirm = new EventEmitter<void>();
    modalBody = '';
    wrService = {
      listQueues: jest.fn().mockResolvedValue([]),
      getMode2Queue: jest.fn().mockResolvedValue(null),
      toggleMode2: jest.fn().mockResolvedValue({}),
      listSchedules: jest.fn().mockResolvedValue({ schedules: [], runs: [] }),
    };
    const modalService = {
      show: jest.fn((_c: any, cfg: any) => {
        modalBody = cfg.initialState.body;
        return { hide: jest.fn(), content: { confirmButton: confirm } };
      }),
    };

    await TestBed.configureTestingModule({ imports: [WaitingRoomAdminComponent] })
      .overrideComponent(WaitingRoomAdminComponent, {
        set: { template: '', providers: [{ provide: BsModalService, useValue: modalService }] },
      })
      .overrideProvider(WaitingRoomAdminService, { useValue: wrService })
      .overrideProvider(ToastService, { useValue: { addMessage: jest.fn() } })
      .compileComponents();

    fixture = TestBed.createComponent(WaitingRoomAdminComponent);
    component = fixture.componentInstance;
    component.mode2StayOnMinutes = 120;
  });

  async function activate() {
    await component.toggleMode2();
    confirm.emit();
    await fixture.whenStable();
  }

  it('blocks a past time with an error and never opens the confirm or calls the API', async () => {
    component.mode2FirstReleaseAt = localValue(-HOUR);
    await activate();
    expect(component.mode2FirstReleaseError).toMatch(/future/);
    expect(modalBody).toBe('');
    expect(wrService.toggleMode2).not.toHaveBeenCalled();
  });

  it('blocks a time more than 24 hours ahead', async () => {
    component.mode2FirstReleaseAt = localValue(25 * HOUR);
    await activate();
    expect(component.mode2FirstReleaseError).toMatch(/24 hours/);
    expect(wrService.toggleMode2).not.toHaveBeenCalled();
  });

  it('passes a valid time to the service as ISO and mentions it in the confirm text', async () => {
    const value = localValue(HOUR);
    component.mode2FirstReleaseAt = value;
    await activate();
    const iso = new Date(`${value}:00-07:00`).toISOString();
    expect(component.mode2FirstReleaseError).toBe('');
    expect(modalBody).toContain('The first batch goes out at');
    expect(wrService.toggleMode2).toHaveBeenCalledWith(true, expect.objectContaining({ firstReleaseAt: iso }));
  });

  it('activates without a first release time when the field is empty', async () => {
    await activate();
    expect(modalBody).not.toContain('first batch');
    expect(wrService.toggleMode2.mock.calls[0][1].firstReleaseAt).toBeUndefined();
  });

  it('ignores the field in manual mode, even with an invalid value', async () => {
    component.mode2ReleaseMode = 'manual';
    component.mode2FirstReleaseAt = localValue(-HOUR);
    await activate();
    expect(component.mode2FirstReleaseError).toBe('');
    expect(wrService.toggleMode2.mock.calls[0][1].firstReleaseAt).toBeUndefined();
  });

  it('requires Stay on for and never calls the API without it', async () => {
    component.mode2StayOnMinutes = null;
    await activate();
    expect(component.mode2StayOnError).toMatch(/stays on/);
    expect(modalBody).toBe('');
    expect(wrService.toggleMode2).not.toHaveBeenCalled();
  });

  it('sends stayOnMinutes and counts the off time from the first release', async () => {
    const value = localValue(HOUR);
    component.mode2FirstReleaseAt = value;
    component.mode2StayOnMinutes = 60;
    const off = DateTime.fromISO(value, { zone: 'UTC-7' }).plus({ minutes: 60 }).toFormat('HH:mm');
    await activate();
    expect(modalBody).toContain(`turns off at`);
    expect(modalBody).toContain(off);
    expect(wrService.toggleMode2).toHaveBeenCalledWith(true, expect.objectContaining({ stayOnMinutes: 60 }));
  });

  it('counts the off time from now when there is no first release', () => {
    component.mode2StayOnMinutes = 30;
    const offMs = Date.parse(component.manualOffAt()) - Date.now();
    expect(offMs).toBeGreaterThan(29 * 60_000);
    expect(offMs).toBeLessThanOrEqual(30 * 60_000);
  });

  it('names the schedule that turned Mode 2 on, and says by hand otherwise', () => {
    component.schedules = [{ scheduleId: 's1', kind: 'daily', startDate: '2026-12-17' } as any];
    component.mode2Queue = { scheduleId: 's1' } as any;
    expect(component.activeScheduleTitle()).toBe('Daily from Thu Dec 17');
    component.mode2Queue = { scheduleId: 'gone' } as any;
    expect(component.activeScheduleTitle()).toBe('a deleted schedule');
    component.mode2Queue = {} as any;
    expect(component.activeScheduleTitle()).toBe('');
  });

  it('shows the first release stat only while it is still ahead', () => {
    component.mode2Queue = { firstReleaseAt: new Date(Date.now() + HOUR).toISOString() } as any;
    expect(component.isFirstReleasePending()).toBe(true);
    component.mode2Queue = { firstReleaseAt: new Date(Date.now() - HOUR).toISOString() } as any;
    expect(component.isFirstReleasePending()).toBe(false);
    component.mode2Queue = {} as any;
    expect(component.isFirstReleasePending()).toBe(false);
  });
});
