import { Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, UntypedFormControl, UntypedFormGroup } from '@angular/forms';
import { BsModalService } from 'ngx-bootstrap/modal';
import { DateTime } from 'luxon';

import {
  Mode2Run, Mode2Schedule, Mode2ScheduleInput, OFFERING_NAMES, Offering, QueueSummary, WaitingRoomAdminService, offeringFor,
} from '../../../services/waiting-room-admin.service';
import { ToastService, ToastTypes } from '../../../services/toast.service';
import { ConfirmationModalComponent } from '../../../shared/components/confirmation-modal/confirmation-modal.component';
import {
  STAY_ON_CHOICES, dayLabel, hmToMinutes, minutesToHm, pacificDateOf, pacificLocalToIso, pacificNowMinutes, pacificTime,
  pacificToday, stayOnLabel,
} from '../pacific-time';

const MIN_RELEASE_GAP_MINUTES = 2;
const DEFAULT_INTERVAL_SECONDS = 300;

// Form fields in page order, with their input ids, so a failed submit can focus the first bad one.
const FIELD_IDS: Record<string, string> = {
  date: 'schedDate', startDate: 'schedStartDate', endDate: 'schedEndDate', onAt: 'schedOnAt',
  firstReleaseAt: 'schedFirstReleaseAt', stayOnMinutes: 'schedStayOn', batchSize: 'schedBatchSize',
  intervalMinutes: 'schedInterval',
};

export function scheduleTitle(s: Mode2Schedule): string {
  if (s.kind === 'once') return `${dayLabel(s.date)} only`;
  return `Daily from ${dayLabel(s.startDate)}`;
}

/** "Sun Dec 20 · on 06:55, first release 07:01, off 08:01"; '' when there is no future run. */
export function nextRunText(s: Mode2Schedule): string {
  if (!s.nextOnAt) return '';
  const release = s.releaseMode === 'auto' && s.firstReleaseAt ? `, first release ${s.firstReleaseAt}` : '';
  const off = s.nextOffAt ? `, off ${pacificTime(s.nextOffAt)}` : '';
  return `${dayLabel(pacificDateOf(s.nextOnAt))} · on ${pacificTime(s.nextOnAt)}${release}${off}`;
}

/**
 * The offering's facility queues a Mode 2 window [from, to) overlaps: open during it, or opening inside it.
 * Each offering's Mode 2 gates only its own site. Open queues count only when the window has begun.
 */
export function countFacilityOverlaps(
  queues: QueueSummary[], offering: Offering, from: number, to: number, now: number = Date.now(),
): number {
  return queues.filter(q => {
    const [, collectionId, activityType] = q.queueId.split('#');
    if (collectionId === 'MODE2' || offeringFor(activityType) !== offering || q.queueStatus === 'closed') return false;
    if (q.queueStatus !== 'pre-open') return from <= now;
    const opens = Date.parse(q.openingTime);
    return opens < to && (opens >= from || from <= now);
  }).length;
}

/** One-line warning for `count` overlapping facility queues; '' when none. `now` = activating now, else a schedule. */
export function facilityOverlapWarning(count: number, now: boolean): string {
  if (!count) return '';
  const many = count > 1;
  const rooms = many ? `${count} facility waiting rooms` : '1 facility waiting room';
  const when = now
    ? `${many ? 'are open or open' : 'is open or opens'} before Mode 2 turns off`
    : `${many ? 'open' : 'opens'} while Mode 2 is on`;
  return `${rooms} ${when}. People let in by Mode 2 will wait again at ${many ? 'those facilities' : 'that facility'}.`;
}

/** Field → message for the schedule form; empty when valid. */
export function scheduleErrors(v: any, now: Date = new Date()): Record<string, string> {
  const errors: Record<string, string> = {};
  const today = pacificToday(now);
  const onAt = hmToMinutes(v.onAt);
  const auto = v.releaseMode === 'auto';
  const firstRelease = hmToMinutes(v.firstReleaseAt);

  if (v.kind === 'once') {
    if (!v.date) errors['date'] = 'Choose a date.';
    else if (v.date < today) errors['date'] = 'This date has passed.';
    else if (v.date === today && onAt <= pacificNowMinutes(now)) errors['onAt'] = 'This time has passed today.';
  } else {
    if (!v.startDate) errors['startDate'] = 'Choose a start date.';
    if (v.endDate && v.startDate && v.endDate < v.startDate) errors['endDate'] = 'Must be on or after the start date.';
  }

  if (isNaN(onAt)) errors['onAt'] = 'Enter the on time.';
  if (auto) {
    if (isNaN(firstRelease)) errors['firstReleaseAt'] = 'Enter the first release time.';
    else if (!isNaN(onAt) && firstRelease < onAt + MIN_RELEASE_GAP_MINUTES) {
      errors['firstReleaseAt'] = `At least ${MIN_RELEASE_GAP_MINUTES} minutes after turn on.`;
    }
  }

  if (!v.stayOnMinutes) errors['stayOnMinutes'] = 'Choose how long it stays on.';
  else {
    const from = auto ? firstRelease : onAt;
    if (!isNaN(from) && from + Number(v.stayOnMinutes) >= 24 * 60) {
      errors['stayOnMinutes'] = 'It would turn off after midnight. It must turn off the same day.';
    }
  }

  if (!Number.isInteger(v.batchSize) || v.batchSize < 1 || v.batchSize > 10000) {
    errors['batchSize'] = 'From 1 to 10000.';
  }
  if (auto && (!Number.isInteger(v.intervalMinutes) || v.intervalMinutes < 1 || v.intervalMinutes > 60)) {
    errors['intervalMinutes'] = 'From 1 to 60 minutes.';
  }
  return errors;
}

function editableFields(s: Mode2Schedule): Mode2ScheduleInput {
  const { kind, date, startDate, endDate, skipDates, onAt, firstReleaseAt, stayOnMinutes,
    batchSize, releaseIntervalSeconds, releaseMode, enabled } = s;
  return { kind, date, startDate, endDate, skipDates, onAt, firstReleaseAt, stayOnMinutes,
    batchSize, releaseIntervalSeconds, releaseMode, enabled };
}

@Component({
  selector: 'app-mode2-schedule',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './mode2-schedule.component.html',
})
export class Mode2ScheduleComponent implements OnChanges {
  @Input() schedules: Mode2Schedule[] = [];
  @Input() runs: Mode2Run[] = [];
  @Input() queues: QueueSummary[] = [];
  @Input() offering: Offering = 'dayuse';
  /** Asks the parent to load schedules and runs again. */
  @Output() changed = new EventEmitter<void>();
  @Output() editingChange = new EventEmitter<boolean>();

  readonly stayOnChoices = STAY_ON_CHOICES;
  readonly minReleaseGap = MIN_RELEASE_GAP_MINUTES;
  readonly dayLabel = dayLabel;
  readonly pacificTime = pacificTime;
  readonly scheduleTitle = scheduleTitle;
  readonly nextRunText = nextRunText;

  formOpen = false;
  editing: Mode2Schedule | null = null;
  submitted = false;
  saving = false;
  conflict = false;
  busy: Record<string, boolean> = {};

  form = new UntypedFormGroup({
    kind: new UntypedFormControl('daily'),
    date: new UntypedFormControl(''),
    startDate: new UntypedFormControl(''),
    endDate: new UntypedFormControl(''),
    onAt: new UntypedFormControl(''),
    firstReleaseAt: new UntypedFormControl(''),
    stayOnMinutes: new UntypedFormControl(null),
    batchSize: new UntypedFormControl(50),
    releaseMode: new UntypedFormControl('auto'),
    intervalMinutes: new UntypedFormControl(5),
  });

  constructor(
    private wrService: WaitingRoomAdminService,
    private toastService: ToastService,
    private modalService: BsModalService,
    private host: ElementRef<HTMLElement>,
  ) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['offering']) this.conflict = false;
  }

  get errors(): Record<string, string> {
    return scheduleErrors(this.form.value);
  }

  /** Error to show for a field, only once the form has been submitted. */
  fieldError(name: string): string {
    return this.submitted ? this.errors[name] ?? '' : '';
  }

  /** aria-describedby for a field: its help text (if any) plus its error while one shows. */
  describedBy(name: string, helpId?: string): string | null {
    const ids = [helpId, this.fieldError(name) ? `${FIELD_IDS[name]}Error` : undefined].filter(Boolean);
    return ids.length ? ids.join(' ') : null;
  }

  /** Pacific off time the form's values give, e.g. "08:01"; '' until computable. */
  formOffAt(): string {
    const v = this.form.value;
    const from = hmToMinutes(v.releaseMode === 'auto' ? v.firstReleaseAt : v.onAt);
    if (isNaN(from) || !v.stayOnMinutes) return '';
    const end = from + Number(v.stayOnMinutes);
    return end < 24 * 60 ? minutesToHm(end) : '';
  }

  /** [on, off) of the form's next run as epoch ms, or null until the form gives a complete one. Skip dates are honoured. */
  private nextRunWindow(): [number, number] | null {
    const v = this.form.value;
    const off = this.formOffAt();
    if (!off || isNaN(hmToMinutes(v.onAt))) return null;
    let date: string = v.kind === 'once' ? v.date : (v.startDate || pacificToday());
    const now = Date.now();
    if (v.kind === 'daily') {
      if (date < pacificToday()) date = pacificToday();
      const skips = this.editing?.skipDates ?? [];
      // A day whose on time has passed, or that is skipped, is not the next run.
      while (skips.includes(date) || Date.parse(pacificLocalToIso(`${date}T${v.onAt}`) ?? '') <= now) {
        date = DateTime.fromISO(date).plus({ days: 1 }).toFormat('yyyy-LL-dd');
      }
      if (v.endDate && date > v.endDate) return null;
    }
    const on = Date.parse(pacificLocalToIso(`${date}T${v.onAt}`) ?? '');
    const end = Date.parse(pacificLocalToIso(`${date}T${off}`) ?? '');
    return isNaN(on) || isNaN(end) ? null : [on, end];
  }

  /** Warning when the form's next run overlaps a facility queue's opening time; '' when none or incomplete. */
  facilityWarning(): string {
    const w = this.nextRunWindow();
    return w ? facilityOverlapWarning(countFacilityOverlaps(this.queues, this.offering, w[0], w[1]), false) : '';
  }

  openAdd(): void {
    this.editing = null;
    this.form.reset({
      kind: 'daily', date: '', startDate: pacificToday(), endDate: '', onAt: '', firstReleaseAt: '',
      stayOnMinutes: null, batchSize: 50, releaseMode: 'auto', intervalMinutes: 5,
    });
    this.open();
  }

  openEdit(s: Mode2Schedule): void {
    this.editing = s;
    this.form.reset({
      kind: s.kind, date: s.date ?? '', startDate: s.startDate ?? '', endDate: s.endDate ?? '',
      onAt: s.onAt, firstReleaseAt: s.firstReleaseAt ?? '', stayOnMinutes: s.stayOnMinutes,
      batchSize: s.batchSize, releaseMode: s.releaseMode, intervalMinutes: s.releaseIntervalSeconds / 60,
    });
    this.open();
  }

  private open(): void {
    this.submitted = false;
    this.conflict = false;
    this.formOpen = true;
    this.editingChange.emit(true);
  }

  close(): void {
    this.formOpen = false;
    this.editing = null;
    this.editingChange.emit(false);
  }

  formInput(): Mode2ScheduleInput {
    const v = this.form.value;
    const auto = v.releaseMode === 'auto';
    const dates = v.kind === 'once'
      ? { date: v.date }
      : { startDate: v.startDate, endDate: v.endDate || null, skipDates: this.editing?.skipDates ?? [] };
    return {
      kind: v.kind,
      ...dates,
      onAt: v.onAt,
      ...(auto ? { firstReleaseAt: v.firstReleaseAt } : {}),
      stayOnMinutes: Number(v.stayOnMinutes),
      batchSize: v.batchSize,
      // The interval field is hidden in manual mode, so it may be empty; the API still wants a valid one.
      releaseIntervalSeconds: auto ? v.intervalMinutes * 60 : this.editing?.releaseIntervalSeconds ?? DEFAULT_INTERVAL_SECONDS,
      releaseMode: v.releaseMode,
      enabled: this.editing?.enabled ?? true,
    };
  }

  async save(): Promise<void> {
    this.submitted = true;
    const errors = this.errors;
    if (Object.keys(errors).length) {
      const first = Object.keys(FIELD_IDS).find(f => errors[f]);
      this.host.nativeElement.querySelector<HTMLElement>(`#${FIELD_IDS[first!]}`)?.focus();
      return;
    }
    this.saving = true;
    try {
      if (this.editing) {
        await this.wrService.updateSchedule(this.editing.scheduleId, { ...this.formInput(), updatedAt: this.editing.updatedAt });
      } else {
        await this.wrService.createSchedule(this.offering, this.formInput());
      }
      this.toastService.addMessage('Schedule saved', 'Success', ToastTypes.SUCCESS);
      this.close();
      this.changed.emit();
    } catch (err) {
      this.handleError(err, 'Failed to save the schedule');
    } finally {
      this.saving = false;
    }
  }

  togglePause(s: Mode2Schedule): Promise<void> {
    return this.update(s, { enabled: !s.enabled }, s.enabled ? 'Schedule paused' : 'Schedule resumed');
  }

  /** A `once` whose date and on time have passed; the API refuses any edit to it, so only Delete is offered. */
  isSpent(s: Mode2Schedule): boolean {
    if (s.kind !== 'once' || !s.date) return false;
    return Date.parse(pacificLocalToIso(`${s.date}T${s.onAt}`) ?? '') <= Date.now();
  }

  /** Daily schedules only: the Pacific date of the next run, which "Skip" adds to skipDates. */
  nextDate(s: Mode2Schedule): string {
    return s.kind === 'daily' && s.nextOnAt ? pacificDateOf(s.nextOnAt) : '';
  }

  skipNext(s: Mode2Schedule): Promise<void> {
    const date = this.nextDate(s);
    return this.update(s, { skipDates: [...(s.skipDates ?? []), date] }, `${dayLabel(date)} skipped`);
  }

  unskip(s: Mode2Schedule, date: string): Promise<void> {
    return this.update(s, { skipDates: (s.skipDates ?? []).filter(d => d !== date) }, `${dayLabel(date)} runs again`);
  }

  /** Skip dates still ahead; the API drops past ones only when a schedule is saved. */
  upcomingSkips(s: Mode2Schedule): string[] {
    const today = pacificToday();
    return (s.skipDates ?? []).filter(d => d >= today).sort();
  }

  /** True when a `once` schedule falls inside an enabled daily one, which it replaces that day. */
  replacesDaily(s: Mode2Schedule): boolean {
    return s.kind === 'once' && !!s.date && this.schedules.some(d =>
      d.kind === 'daily' && d.enabled && !!d.startDate && d.startDate <= s.date! && (!d.endDate || d.endDate >= s.date!));
  }

  ruleText(s: Mode2Schedule): string {
    const auto = s.releaseMode === 'auto';
    const from = hmToMinutes(auto ? s.firstReleaseAt : s.onAt);
    const off = isNaN(from) ? '' : ` (off ${minutesToHm(from + s.stayOnMinutes)})`;
    const parts = [`On ${s.onAt}`];
    if (auto) parts.push(`first release ${s.firstReleaseAt}`);
    parts.push(`on for ${stayOnLabel(s.stayOnMinutes)}${auto ? ' after' : ''}${off}`);
    parts.push(auto ? `batch ${s.batchSize}, auto every ${s.releaseIntervalSeconds / 60} min` : `batch ${s.batchSize}, manual release`);
    return parts.join(' · ');
  }

  remove(s: Mode2Schedule): void {
    const modalRef = this.modalService.show(ConfirmationModalComponent, {
      initialState: {
        title: 'Delete Schedule',
        body: `Delete the ${OFFERING_NAMES[this.offering].toLowerCase()} schedule "${scheduleTitle(s)}"? If it already turned Mode 2 on today, Mode 2 still turns off at its set time.`,
        confirmText: 'Delete',
        confirmClass: 'btn btn-danger',
      },
    });
    modalRef.content?.confirmButton.subscribe(async () => {
      modalRef.hide();
      this.busy[s.scheduleId] = true;
      try {
        await this.wrService.deleteSchedule(s.scheduleId);
        this.toastService.addMessage('Schedule deleted', 'Success', ToastTypes.SUCCESS);
        this.changed.emit();
      } catch (err) {
        this.handleError(err, 'Failed to delete the schedule');
      } finally {
        delete this.busy[s.scheduleId];
      }
    });
  }

  reload(): void {
    this.conflict = false;
    this.close();
    this.changed.emit();
  }

  runResultLabel(result: string): string {
    return { ok: 'Done', skipped: 'Skipped', failed: 'Failed' }[result] ?? result;
  }

  private async update(s: Mode2Schedule, changes: Partial<Mode2ScheduleInput>, done: string): Promise<void> {
    this.busy[s.scheduleId] = true;
    try {
      const saved = await this.wrService.updateSchedule(s.scheduleId, { ...editableFields(s), ...changes, updatedAt: s.updatedAt });
      // Take the new updatedAt now, so a second click before the reload lands doesn't send a stale one.
      if (saved) Object.assign(s, saved);
      this.toastService.addMessage(done, 'Success', ToastTypes.SUCCESS);
      this.changed.emit();
    } catch (err) {
      this.handleError(err, 'Failed to update the schedule');
    } finally {
      delete this.busy[s.scheduleId];
    }
  }

  private handleError(err: any, fallback: string): void {
    if (err?.status === 409) {
      this.conflict = true;
      return;
    }
    this.toastService.addMessage(err?.error?.msg || fallback, 'Error', ToastTypes.ERROR);
  }
}
