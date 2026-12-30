import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DateTime } from 'luxon';
import { EventEmitter } from '@angular/core';
import { Subject, filter, map } from 'rxjs';
import { BsModalService } from 'ngx-bootstrap/modal';
import { WaitingRoomAdminComponent } from './waiting-room-admin.component';
import { WaitingRoomAdminService } from '../../services/waiting-room-admin.service';
import { ToastService } from '../../services/toast.service';
import { RealtimeEvent, RealtimeService } from '../../services/realtime.service';

describe('WaitingRoomAdminComponent Mode 2 activation', () => {
  let fixture: ComponentFixture<WaitingRoomAdminComponent>;
  let component: WaitingRoomAdminComponent;
  let wrService: any;
  let modalBody: string;
  let modalTitle: string;
  let confirm: EventEmitter<void>;
  let events: Subject<RealtimeEvent>;
  let realtime: { topic$: jest.Mock; refetchOn: jest.Mock };

  const HOUR = 3600 * 1000;
  // datetime-local value in Pacific (UTC-7), minute precision, for now + offsetMs
  const localValue = (offsetMs: number) =>
    DateTime.fromMillis(Date.now() + offsetMs, { zone: 'UTC-7' }).toFormat("yyyy-LL-dd'T'HH:mm");

  beforeEach(async () => {
    confirm = new EventEmitter<void>();
    events = new Subject<RealtimeEvent>();
    realtime = {
      topic$: jest.fn(() => events.asObservable()),
      refetchOn: jest.fn((_topic: string, match: (e: RealtimeEvent) => boolean) => events.pipe(filter(match), map(() => undefined))),
    };
    modalBody = '';
    wrService = {
      listQueues: jest.fn().mockResolvedValue([]),
      toggleMode2: jest.fn().mockResolvedValue({}),
      listSchedules: jest.fn().mockResolvedValue({ schedules: [], runs: [] }),
    };
    const modalService = {
      show: jest.fn((_c: any, cfg: any) => {
        modalBody = cfg.initialState.body;
        modalTitle = cfg.initialState.title;
        return { hide: jest.fn(), content: { confirmButton: confirm } };
      }),
    };

    await TestBed.configureTestingModule({ imports: [WaitingRoomAdminComponent] })
      .overrideComponent(WaitingRoomAdminComponent, {
        set: { template: '', providers: [{ provide: BsModalService, useValue: modalService }] },
      })
      .overrideProvider(WaitingRoomAdminService, { useValue: wrService })
      .overrideProvider(ToastService, { useValue: { addMessage: jest.fn() } })
      .overrideProvider(RealtimeService, { useValue: realtime })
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

  it('lists queues by opening time, latest first', async () => {
    const queue = (queueId: string, openingTime: string) => ({ queueId, openingTime, queueStatus: 'closed' });
    wrService.listQueues.mockResolvedValue([
      queue('second', '2026-12-14T15:00:00.000Z'),
      queue('oldest', '2026-12-01T15:00:00.000Z'),
      queue('latest', '2026-12-14T08:30:00-07:00'), // 15:30 UTC
    ]);
    await component.loadQueues();
    expect(component.queues.map(q => q.queueId)).toEqual(['latest', 'second', 'oldest']);
  });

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
    expect(wrService.toggleMode2).toHaveBeenCalledWith('dayuse', true, expect.objectContaining({ firstReleaseAt: iso }));
  });

  it('activates without a first release time when the field is empty', async () => {
    await activate();
    expect(modalBody).not.toContain('first batch');
    expect(wrService.toggleMode2.mock.calls[0][2].firstReleaseAt).toBeUndefined();
  });

  it('ignores the field in manual mode, even with an invalid value', async () => {
    component.mode2ReleaseMode = 'manual';
    component.mode2FirstReleaseAt = localValue(-HOUR);
    await activate();
    expect(component.mode2FirstReleaseError).toBe('');
    expect(wrService.toggleMode2.mock.calls[0][2].firstReleaseAt).toBeUndefined();
  });

  it('names the release interval in auto mode', async () => {
    await activate();
    expect(modalBody).toContain('admitted every 5 minutes');
  });

  it('says batches go out on Release Batch in manual mode, with no interval', async () => {
    component.mode2ReleaseMode = 'manual';
    await activate();
    expect(modalBody).toContain('each time you press Release Batch');
    expect(modalBody).not.toContain('every');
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
    expect(wrService.toggleMode2).toHaveBeenCalledWith('dayuse', true, expect.objectContaining({ stayOnMinutes: 60 }));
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

  describe('facility queue overlap', () => {
    const queue = (status: string, openingTime: string, type = 'dayuse') =>
      ({ queueId: `QUEUE#bcparks_1#${type}#1#2026-12-17`, queueStatus: status, openingTime }) as any;

    it('adds one line to the confirm when day-use facility queues are open or open before Mode 2 turns off', async () => {
      component.queues = [
        queue('releasing', new Date(Date.now() - HOUR).toISOString()),
        queue('pre-open', new Date(Date.now() + HOUR).toISOString()),
        queue('pre-open', new Date(Date.now() + 5 * HOUR).toISOString()),
        queue('releasing', new Date(Date.now() - HOUR).toISOString(), 'backcountryCamp'),
      ];
      await activate();
      expect(modalBody).toContain('2 facility waiting rooms are open or open before Mode 2 turns off.');
      expect(modalBody).toContain('will wait again at those facilities.');
      expect(wrService.toggleMode2).toHaveBeenCalled();
    });

    it('adds nothing when no facility queue overlaps', async () => {
      component.queues = [queue('pre-open', new Date(Date.now() + 5 * HOUR).toISOString())];
      await activate();
      expect(modalBody).not.toContain('facility');
    });
  });

  it('reloads the queue list after a release, so the card and the switch agree', async () => {
    component.mode2Active = true;
    wrService.releaseMode2Batch = jest.fn().mockResolvedValue({ admitted: 0 });
    await component.releaseMode2();
    expect(wrService.releaseMode2Batch).toHaveBeenCalledWith('dayuse');
    expect(component.mode2Active).toBe(false);
  });

  describe('offering switch', () => {
    it("switching reloads that offering's Mode 2 queue and schedules and clears the form", async () => {
      component.mode2BatchSize = 200;
      wrService.listQueues.mockResolvedValue([
        { queueId: 'QUEUE#MODE2#global#1#2026-12-17', queueStatus: 'releasing' },
        { queueId: 'QUEUE#MODE2#backcountry#1#2026-12-17', queueStatus: 'releasing', autoOffAt: 'bc' },
      ]);
      await component.selectOffering('backcountry');
      expect(component.mode2Active).toBe(true);
      expect(component.mode2Queue?.['autoOffAt']).toBe('bc');
      expect(wrService.listSchedules).toHaveBeenLastCalledWith('backcountry');
      expect(component.mode2BatchSize).toBe(50);
      expect(component.mode2StayOnMinutes).toBeNull();
    });

    it('turns on Mode 2 for the selected offering and names it in the confirm', async () => {
      await component.selectOffering('backcountry');
      component.mode2StayOnMinutes = 60;
      await activate();
      expect(modalTitle).toBe('Turn on Mode 2 for backcountry?');
      expect(wrService.toggleMode2).toHaveBeenCalledWith('backcountry', true, expect.anything());
    });

    it('ignores a load for the offering the admin has since switched away from', async () => {
      let resolveOld!: (v: any) => void;
      wrService.listSchedules.mockReturnValueOnce(new Promise(r => { resolveOld = r; }));
      const oldLoad = component.loadSchedules();
      await component.selectOffering('backcountry');
      resolveOld({ schedules: [{ scheduleId: 'dayuse-1' }], runs: [] });
      await oldLoad;
      expect(component.schedules).toEqual([]);
    });
  });

  describe('realtime', () => {
    const MODE2_ID = 'QUEUE#MODE2#global#1#2026-12-17';
    const event = (type: string, id: string, data: object = {}) =>
      ({ v: 1, topic: 'waitingRoom', type, id, at: Date.now(), data }) as RealtimeEvent;

    beforeEach(async () => {
      wrService.listQueues.mockResolvedValue([
        { queueId: MODE2_ID, queueStatus: 'releasing', totalEntries: 10, admittedCount: 2 },
      ]);
      await component.ngOnInit();
      wrService.listQueues.mockClear();
      wrService.listSchedules.mockClear();
    });

    it('reloads queues and schedules on a change until destroyed', async () => {
      events.next(event('changed', MODE2_ID));
      await fixture.whenStable();
      expect(wrService.listQueues).toHaveBeenCalledTimes(1);
      expect(wrService.listSchedules).toHaveBeenCalledWith('dayuse');
      expect(component.mode2Active).toBe(true);

      component.ngOnDestroy();
      events.next(event('changed', MODE2_ID));
      expect(wrService.listQueues).toHaveBeenCalledTimes(1);
    });

    it('updates a listed queue from counts in place, in the table and the Mode 2 card, without a fetch', async () => {
      events.next(event('counts', MODE2_ID, { offering: 'dayuse', queueStatus: 'releasing', totalEntries: 25, admittedCount: 7, abandonedCount: 3 }));
      await fixture.whenStable();
      expect(wrService.listQueues).not.toHaveBeenCalled();
      expect(component.queues[0]).toEqual(expect.objectContaining({ totalEntries: 25, admittedCount: 7, abandonedCount: 3 }));
      expect(component.mode2Queue).toEqual(expect.objectContaining({ totalEntries: 25, admittedCount: 7, abandonedCount: 3 }));
    });

    it('turns the Mode 2 card off when counts close its queue', () => {
      events.next(event('counts', MODE2_ID, { offering: 'dayuse', queueStatus: 'closed', totalEntries: 25, admittedCount: 7, abandonedCount: 3 }));
      expect(component.mode2Active).toBe(false);
      expect(component.mode2Queue).toBeNull();
    });

    it('reloads on counts for a queue not on the page', async () => {
      events.next(event('counts', 'QUEUE#bcparks_1#dayuse#1#2026-12-18', { totalEntries: 1, admittedCount: 0 }));
      await fixture.whenStable();
      expect(wrService.listQueues).toHaveBeenCalledTimes(1);
    });
  });

  describe('create queues toast', () => {
    let toast: any;
    beforeEach(() => {
      toast = TestBed.inject(ToastService);
      component.createForm.setValue({
        collectionId: 'c', activityType: 'dayuse', activityId: '1',
        openingTimes: [],
      });
      component.addOpeningTimeRow();
      component.openingTimesArray.at(0).setValue({ startDate: '2026-12-20', openingTime: '2026-12-20T07:00' });
    });

    it('lists the refusal reasons even when some queues were created', async () => {
      wrService.createQueues = jest.fn().mockResolvedValue({
        created: [{}], errors: [{ startDate: '2026-12-21', reason: 'Mode 2 is on then' }],
      });
      await component.submitCreate();
      expect(toast.addMessage).toHaveBeenCalledWith('Created 1 queue(s), 1 error(s)', 'Success', expect.anything());
      expect(toast.addMessage).toHaveBeenCalledWith('2026-12-21: Mode 2 is on then', 'Error', expect.anything());
    });

    it('reads the opening time as Pacific whatever the browser time zone', async () => {
      wrService.createQueues = jest.fn().mockResolvedValue({ created: [{}], errors: [] });
      await component.submitCreate();
      expect(wrService.createQueues).toHaveBeenCalledWith(expect.objectContaining({
        openingTimes: [{ startDate: '2026-12-20', openingTime: '2026-12-20T14:00:00.000Z' }],
      }));
    });

    it('shows no error toast when nothing was refused', async () => {
      wrService.createQueues = jest.fn().mockResolvedValue({ created: [{}], errors: [] });
      await component.submitCreate();
      expect(toast.addMessage).toHaveBeenCalledTimes(1);
    });
  });
});

describe('WaitingRoomAdminComponent offering switch', () => {
  it("labels each button with that offering's Mode 2 state and marks the selected one pressed", async () => {
    const wrService = {
      listQueues: jest.fn().mockResolvedValue([{ queueId: 'QUEUE#MODE2#backcountry#1#2026-12-17', queueStatus: 'releasing' }]),
      listSchedules: jest.fn().mockResolvedValue({ schedules: [], runs: [] }),
    };
    await TestBed.configureTestingModule({ imports: [WaitingRoomAdminComponent] })
      .overrideComponent(WaitingRoomAdminComponent, { set: { providers: [{ provide: BsModalService, useValue: {} }] } })
      .overrideProvider(WaitingRoomAdminService, { useValue: wrService })
      .overrideProvider(ToastService, { useValue: { addMessage: jest.fn() } })
      .overrideProvider(RealtimeService, { useValue: { topic$: jest.fn(() => new Subject()), refetchOn: jest.fn(() => new Subject<void>()) } })
      .compileComponents();
    const fixture = TestBed.createComponent(WaitingRoomAdminComponent);
    await fixture.componentInstance.ngOnInit();
    fixture.detectChanges();
    const buttons = [...fixture.nativeElement.querySelectorAll('[role="group"] button')] as HTMLButtonElement[];
    expect(buttons.map(b => b.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['Day use · Off', 'Backcountry · On']);
    expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  });
});

describe('WaitingRoomAdminComponent queue details', () => {
  it.each([
    ['the saved totals', { abandonedCount: 9 }, '9 Abandoned'],
    ['the abandoned entries when there is no saved total', {}, '8 Abandoned'],
  ])('shows %s', async (_name, saved, abandoned) => {
    const queueId = 'QUEUE#MODE2#global#1#2026-12-28';
    const wrService = {
      listQueues: jest.fn().mockResolvedValue([{ queueId, queueStatus: 'closed', totalEntries: 13, admittedCount: 4 }]),
      listSchedules: jest.fn().mockResolvedValue({ schedules: [], runs: [] }),
      getQueueMetrics: jest.fn().mockResolvedValue({
        queueId, admittedCount: 4, ...saved,
        counts: { waiting: 0, admitting: 0, admitted: 1, expired: 3, abandoned: 8 },
      }),
    };
    await TestBed.configureTestingModule({ imports: [WaitingRoomAdminComponent] })
      .overrideComponent(WaitingRoomAdminComponent, { set: { providers: [{ provide: BsModalService, useValue: {} }] } })
      .overrideProvider(WaitingRoomAdminService, { useValue: wrService })
      .overrideProvider(ToastService, { useValue: { addMessage: jest.fn() } })
      .overrideProvider(RealtimeService, { useValue: { topic$: jest.fn(() => new Subject()), refetchOn: jest.fn(() => new Subject<void>()) } })
      .compileComponents();
    const fixture = TestBed.createComponent(WaitingRoomAdminComponent);
    await fixture.componentInstance.ngOnInit();
    await fixture.componentInstance.toggleMetrics(queueId);
    fixture.detectChanges();
    const cards = [...fixture.nativeElement.querySelectorAll('.metrics-row .metric-card')] as HTMLElement[];
    expect(cards.slice(0, 5).map(c => [...c.children].map(e => e.textContent!.trim()).join(' ')))
      .toEqual(['0 Waiting', '0 Admitting', '4 Admitted', '3 Expired', abandoned]);
  });
});
