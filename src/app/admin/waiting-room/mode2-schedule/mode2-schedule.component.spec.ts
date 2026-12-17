import { SimpleChange } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BsModalService } from 'ngx-bootstrap/modal';
import { Mode2ScheduleComponent, countFacilityOverlaps, facilityOverlapWarning, nextRunText, scheduleErrors } from './mode2-schedule.component';
import { WaitingRoomAdminService } from '../../../services/waiting-room-admin.service';
import { ToastService } from '../../../services/toast.service';
import { pacificLocalToIso, pacificTime, pacificToday } from '../pacific-time';

// 11:00 Pacific on Wed Dec 16 2026
const NOW = new Date('2026-12-16T18:00:00Z');

const valid = {
  kind: 'once', date: '2026-12-17', startDate: '', endDate: '', onAt: '06:55', firstReleaseAt: '07:01',
  stayOnMinutes: 60, batchSize: 100, releaseMode: 'auto', intervalMinutes: 5,
};

describe('pacific time helpers', () => {
  it('convert with a fixed UTC-7 in January and in July', () => {
    expect(pacificLocalToIso('2027-01-15T06:55')).toBe('2027-01-15T13:55:00.000Z');
    expect(pacificLocalToIso('2027-07-15T06:55')).toBe('2027-07-15T13:55:00.000Z');
    expect(pacificTime('2027-01-15T13:55:00.000Z')).toBe('06:55');
  });

  it('roll the Pacific date over at 17:00 UTC-7, not at UTC midnight', () => {
    expect(pacificToday(new Date('2026-12-17T01:30:00Z'))).toBe('2026-12-16');
    expect(pacificToday(new Date('2026-12-17T07:00:00Z'))).toBe('2026-12-17');
  });
});

describe('scheduleErrors', () => {
  it('accepts a valid once schedule', () => {
    expect(scheduleErrors(valid, NOW)).toEqual({});
  });

  it('wants the first release at least 2 minutes after turn on', () => {
    expect(scheduleErrors({ ...valid, firstReleaseAt: '06:56' }, NOW)['firstReleaseAt']).toMatch(/2 minutes/);
    expect(scheduleErrors({ ...valid, firstReleaseAt: '06:57' }, NOW)).toEqual({});
  });

  it('ignores the first release in manual mode', () => {
    expect(scheduleErrors({ ...valid, releaseMode: 'manual', firstReleaseAt: '' }, NOW)).toEqual({});
  });

  it('requires Stay on', () => {
    expect(scheduleErrors({ ...valid, stayOnMinutes: null }, NOW)['stayOnMinutes']).toMatch(/stays on/);
  });

  it('refuses a once date or time that has passed', () => {
    expect(scheduleErrors({ ...valid, date: '2026-12-15' }, NOW)['date']).toMatch(/passed/);
    expect(scheduleErrors({ ...valid, date: '2026-12-16', onAt: '10:59', firstReleaseAt: '11:05' }, NOW)['onAt']).toMatch(/passed/);
    expect(scheduleErrors({ ...valid, date: '2026-12-16', onAt: '11:30', firstReleaseAt: '11:35' }, NOW)).toEqual({});
  });

  it('wants the end time on the same day', () => {
    const late = { ...valid, onAt: '20:55', firstReleaseAt: '21:01' };
    expect(scheduleErrors({ ...late, stayOnMinutes: 180 }, NOW)['stayOnMinutes']).toMatch(/same day/);
    expect(scheduleErrors({ ...late, stayOnMinutes: 120 }, NOW)).toEqual({});
  });

  it('checks daily start and end dates', () => {
    const daily = { ...valid, kind: 'daily', date: '', startDate: '2026-12-20' };
    expect(scheduleErrors(daily, NOW)).toEqual({});
    expect(scheduleErrors({ ...daily, startDate: '' }, NOW)['startDate']).toBeTruthy();
    expect(scheduleErrors({ ...daily, endDate: '2026-12-19' }, NOW)['endDate']).toMatch(/after the start/);
  });
});

describe('nextRunText', () => {
  it('describes the next run in Pacific time', () => {
    const s: any = { nextOnAt: '2026-12-20T13:55:00.000Z', nextOffAt: '2026-12-20T15:01:00.000Z', releaseMode: 'auto', firstReleaseAt: '07:01' };
    expect(nextRunText(s)).toBe('Sun Dec 20 · on 06:55, first release 07:01, off 08:01');
    expect(nextRunText({ ...s, nextOnAt: null })).toBe('');
  });
});

describe('Mode2ScheduleComponent', () => {
  let component: Mode2ScheduleComponent;
  let wrService: any;
  let toast: any;
  const makeDaily = (): any => ({
    scheduleId: 's1', kind: 'daily', startDate: '2026-12-17', endDate: null, skipDates: ['2026-12-25'],
    onAt: '06:55', firstReleaseAt: '07:01', stayOnMinutes: 60, batchSize: 100, releaseIntervalSeconds: 300,
    releaseMode: 'auto', enabled: true, updatedAt: 'T1', nextOnAt: '2026-12-20T13:55:00.000Z',
  });
  let daily: any;

  beforeEach(async () => {
    wrService = {
      createSchedule: jest.fn().mockResolvedValue({}),
      updateSchedule: jest.fn().mockResolvedValue({}),
      deleteSchedule: jest.fn().mockResolvedValue(undefined),
    };
    toast = { addMessage: jest.fn() };
    daily = makeDaily();
    await TestBed.configureTestingModule({ imports: [Mode2ScheduleComponent] })
      .overrideComponent(Mode2ScheduleComponent, {
        set: { template: '', providers: [{ provide: BsModalService, useValue: { show: jest.fn() } }] },
      })
      .overrideProvider(WaitingRoomAdminService, { useValue: wrService })
      .overrideProvider(ToastService, { useValue: toast })
      .compileComponents();
    component = TestBed.createComponent(Mode2ScheduleComponent).componentInstance;
  });

  it('does not save an invalid form', async () => {
    component.openAdd();
    await component.save();
    expect(component.fieldError('onAt')).toBeTruthy();
    expect(component.fieldError('stayOnMinutes')).toBeTruthy();
    expect(wrService.createSchedule).not.toHaveBeenCalled();
  });

  it('creates a daily schedule for its offering with no end date and no firstReleaseAt in manual mode', async () => {
    const changed = jest.fn();
    component.changed.subscribe(changed);
    component.offering = 'backcountry';
    component.openAdd();
    component.form.patchValue({ startDate: '2099-01-01', onAt: '06:55', stayOnMinutes: 30, releaseMode: 'manual', intervalMinutes: null });
    await component.save();
    expect(wrService.createSchedule).toHaveBeenCalledWith('backcountry', {
      kind: 'daily', startDate: '2099-01-01', endDate: null, skipDates: [], onAt: '06:55', stayOnMinutes: 30,
      batchSize: 50, releaseIntervalSeconds: 300, releaseMode: 'manual', enabled: true,
    });
    expect(changed).toHaveBeenCalled();
    expect(component.formOpen).toBe(false);
  });

  it('edits with the updatedAt it loaded, keeping skip dates', async () => {
    component.openEdit(daily);
    component.form.patchValue({ onAt: '06:50' });
    await component.save();
    expect(wrService.updateSchedule).toHaveBeenCalledWith('s1', expect.objectContaining({
      onAt: '06:50', skipDates: ['2026-12-25'], updatedAt: 'T1',
    }));
  });

  it('shows the reload message on a 409 and keeps the form open', async () => {
    wrService.updateSchedule.mockRejectedValue({ status: 409 });
    component.openEdit(daily);
    await component.save();
    expect(component.conflict).toBe(true);
    expect(component.formOpen).toBe(true);
    expect(toast.addMessage).not.toHaveBeenCalled();
  });

  it("clears the reload message when the offering changes, since it was about the other offering's schedule", () => {
    component.conflict = true;
    component.ngOnChanges({ offering: new SimpleChange('dayuse', 'backcountry', false) });
    expect(component.conflict).toBe(false);
  });

  it('shows the API message on a 400', async () => {
    wrService.createSchedule.mockRejectedValue({ status: 400, error: { msg: 'A schedule already runs on that date' } });
    component.openAdd();
    component.form.patchValue({ startDate: '2099-01-01', onAt: '06:55', firstReleaseAt: '07:01', stayOnMinutes: 60 });
    await component.save();
    expect(toast.addMessage).toHaveBeenCalledWith('A schedule already runs on that date', 'Error', expect.anything());
  });

  it('pauses and skips the next date with a full PUT', async () => {
    await component.togglePause(daily);
    expect(wrService.updateSchedule).toHaveBeenLastCalledWith('s1', expect.objectContaining({ enabled: false, onAt: '06:55', updatedAt: 'T1' }));
    await component.skipNext(daily);
    expect(wrService.updateSchedule).toHaveBeenLastCalledWith('s1', expect.objectContaining({ skipDates: ['2026-12-25', '2026-12-20'] }));
  });

  it('sends the updatedAt from the first PUT on a quick second action', async () => {
    wrService.updateSchedule
      .mockResolvedValueOnce({ ...makeDaily(), enabled: false, updatedAt: 'T2' })
      .mockResolvedValueOnce({ ...makeDaily(), updatedAt: 'T3' });
    await component.togglePause(daily);
    await component.togglePause(daily);
    expect(wrService.updateSchedule.mock.calls[1][1]).toEqual(expect.objectContaining({ enabled: true, updatedAt: 'T2' }));
  });

  it('treats a once whose on time has passed as spent, and a future or daily one as not', () => {
    expect(component.isSpent({ kind: 'once', date: '2020-01-01', onAt: '06:55' } as any)).toBe(true);
    expect(component.isSpent({ kind: 'once', date: '2099-01-01', onAt: '06:55' } as any)).toBe(false);
    expect(component.isSpent({ ...daily, startDate: '2020-01-01' })).toBe(false);
  });

  it('marks a once schedule inside an enabled daily as replacing it', () => {
    component.schedules = [daily];
    expect(component.replacesDaily({ kind: 'once', date: '2026-12-24' } as any)).toBe(true);
    component.schedules = [{ ...daily, enabled: false }];
    expect(component.replacesDaily({ kind: 'once', date: '2026-12-24' } as any)).toBe(false);
  });
});

describe('Mode2ScheduleComponent form', () => {
  it('focuses the first invalid field and links it to its error on a failed save', async () => {
    await TestBed.configureTestingModule({ imports: [Mode2ScheduleComponent] })
      .overrideComponent(Mode2ScheduleComponent, {
        set: { providers: [{ provide: BsModalService, useValue: { show: jest.fn() } }] },
      })
      .overrideProvider(WaitingRoomAdminService, { useValue: { createSchedule: jest.fn() } })
      .overrideProvider(ToastService, { useValue: { addMessage: jest.fn() } })
      .compileComponents();
    const fixture = TestBed.createComponent(Mode2ScheduleComponent);
    fixture.componentInstance.openAdd();
    fixture.detectChanges();
    await fixture.componentInstance.save();
    fixture.detectChanges();
    const onAt = fixture.nativeElement.querySelector('#schedOnAt') as HTMLElement;
    expect(document.activeElement).toBe(onAt);
    expect(onAt.getAttribute('aria-invalid')).toBe('true');
    expect(onAt.getAttribute('aria-describedby')).toBe('schedOnAtError');
    expect(fixture.nativeElement.querySelector('#schedOnAtError').textContent).toContain('Enter the on time');
  });
});

describe('facility overlap', () => {
  const NOW_MS = NOW.getTime();
  const HOUR = 3600 * 1000;
  const q = (type: string, status: string, opens: number, collection = 'bcparks_1') =>
    ({ queueId: `QUEUE#${collection}#${type}#1#2026-12-17`, queueStatus: status, openingTime: new Date(opens).toISOString() }) as any;

  it('counts open day-use queues once the window has begun, not backcountry, Mode 2 or closed ones', () => {
    const queues = [
      q('frontcountryCamp', 'releasing', NOW_MS - HOUR),
      q('dayuse', 'randomizing', NOW_MS - HOUR),
      q('backcountryCamp', 'releasing', NOW_MS - HOUR),
      q('dayuse', 'closed', NOW_MS - HOUR),
      q('dayuse', 'releasing', NOW_MS - HOUR, 'MODE2'),
    ];
    expect(countFacilityOverlaps(queues, 'dayuse', NOW_MS, NOW_MS + HOUR, NOW_MS)).toBe(2);
    // A future window does not count queues that are open now.
    expect(countFacilityOverlaps(queues, 'dayuse', NOW_MS + 5 * HOUR, NOW_MS + 6 * HOUR, NOW_MS)).toBe(0);
  });

  it('counts only backcountry queues for backcountry', () => {
    const queues = [
      q('backcountryCamp', 'releasing', NOW_MS - HOUR),
      q('dayuse', 'releasing', NOW_MS - HOUR),
      q('frontcountryCamp', 'pre-open', NOW_MS + 10 * 60_000),
      q('backcountry', 'releasing', NOW_MS - HOUR, 'MODE2'),
    ];
    expect(countFacilityOverlaps(queues, 'backcountry', NOW_MS, NOW_MS + HOUR, NOW_MS)).toBe(1);
  });

  it('counts a pre-open queue only when it opens before the window ends', () => {
    const queues = [q('dayuse', 'pre-open', NOW_MS + 30 * 60_000), q('dayuse', 'pre-open', NOW_MS + 3 * HOUR)];
    expect(countFacilityOverlaps(queues, 'dayuse', NOW_MS, NOW_MS + HOUR, NOW_MS)).toBe(1);
  });

  it('counts a pre-open queue that is already open-able when Mode 2 turns on now, not for a later window', () => {
    const queues = [q('dayuse', 'pre-open', NOW_MS - HOUR)];
    expect(countFacilityOverlaps(queues, 'dayuse', NOW_MS, NOW_MS + HOUR, NOW_MS)).toBe(1);
    expect(countFacilityOverlaps(queues, 'dayuse', NOW_MS + 5 * HOUR, NOW_MS + 6 * HOUR, NOW_MS)).toBe(0);
  });

  it('counts a pre-open queue opening inside a later window, not at its end', () => {
    const from = NOW_MS + 5 * HOUR;
    expect(countFacilityOverlaps([q('dayuse', 'pre-open', from + 10 * 60_000)], 'dayuse', from, from + HOUR, NOW_MS)).toBe(1);
    expect(countFacilityOverlaps([q('dayuse', 'pre-open', from + HOUR)], 'dayuse', from, from + HOUR, NOW_MS)).toBe(0);
    expect(countFacilityOverlaps([q('dayuse', 'pre-open', from - 1)], 'dayuse', from, from + HOUR, NOW_MS)).toBe(0);
  });

  it('words the warning for one and for many, and is empty for none', () => {
    expect(facilityOverlapWarning(0, true)).toBe('');
    expect(facilityOverlapWarning(3, true)).toBe(
      '3 facility waiting rooms are open or open before Mode 2 turns off. People let in by Mode 2 will wait again at those facilities.');
    expect(facilityOverlapWarning(1, false)).toBe(
      '1 facility waiting room opens while Mode 2 is on. People let in by Mode 2 will wait again at that facility.');
  });
});

describe('Mode2ScheduleComponent facility warning', () => {
  let component: Mode2ScheduleComponent;
  const date = '2099-01-05';
  const queue = (opens: string) =>
    ({ queueId: `QUEUE#bcparks_1#dayuse#1#${date}`, queueStatus: 'pre-open', openingTime: pacificLocalToIso(`${date}T${opens}`) }) as any;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [Mode2ScheduleComponent] })
      .overrideComponent(Mode2ScheduleComponent, {
        set: { providers: [{ provide: BsModalService, useValue: { show: jest.fn() } }] },
      })
      .overrideProvider(WaitingRoomAdminService, { useValue: {} })
      .overrideProvider(ToastService, { useValue: { addMessage: jest.fn() } })
      .compileComponents();
    component = TestBed.createComponent(Mode2ScheduleComponent).componentInstance;
    component.openAdd();
    component.form.patchValue({
      kind: 'once', date, onAt: '06:55', firstReleaseAt: '07:01', stayOnMinutes: 60, releaseMode: 'auto',
    });
  });

  it('warns when a facility queue opens inside the run, and stays quiet outside it', () => {
    component.queues = [queue('07:30')];
    expect(component.facilityWarning()).toContain('1 facility waiting room opens while Mode 2 is on');
    component.queues = [queue('08:30')];
    expect(component.facilityWarning()).toBe('');
  });

  it("counts only the selected offering's facility queues", () => {
    component.queues = [queue('07:30')];
    component.offering = 'backcountry';
    expect(component.facilityWarning()).toBe('');
  });

  it('is quiet until the form can give an off time', () => {
    component.queues = [queue('07:30')];
    component.form.patchValue({ stayOnMinutes: null });
    expect(component.facilityWarning()).toBe('');
  });

  it('checks a daily schedule on its first run date, skipping skip dates', () => {
    component.queues = [queue('07:30')];
    component.form.patchValue({ kind: 'daily', startDate: date });
    expect(component.facilityWarning()).not.toBe('');
    component.editing = { skipDates: [date] } as any;
    expect(component.facilityWarning()).toBe('');
  });
});
