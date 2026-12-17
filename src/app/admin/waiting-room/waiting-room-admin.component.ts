import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, UntypedFormArray, UntypedFormControl, UntypedFormGroup, Validators } from '@angular/forms';
import { BsModalService } from 'ngx-bootstrap/modal';

import {
  WaitingRoomAdminService, QueueSummary, QueueMetrics, OpeningTimeEntry, Mode2Schedule, Mode2Run,
} from '../../services/waiting-room-admin.service';
import { ToastService, ToastTypes } from '../../services/toast.service';
import { ConfirmationModalComponent } from '../../shared/components/confirmation-modal/confirmation-modal.component';
import { Mode2ScheduleComponent, countFacilityOverlaps, facilityOverlapWarning, nextRunText, scheduleTitle } from './mode2-schedule/mode2-schedule.component';
import { STAY_ON_CHOICES, pacificDayTime, pacificLocalToIso, pacificTime, pacificToday, stayOnLabel } from './pacific-time';

const MODE2_MAX_FIRST_RELEASE_MS = 24 * 60 * 60 * 1000;

@Component({
  selector: 'app-waiting-room-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, Mode2ScheduleComponent],
  providers: [BsModalService],
  templateUrl: './waiting-room-admin.component.html',
  styleUrls: ['./waiting-room-admin.component.scss'],
})
export class WaitingRoomAdminComponent implements OnInit {
  loading = true;
  mode2Active = false;
  mode2Saving = false;
  mode2Releasing = false;
  mode2Queue: QueueSummary | null = null;

  // Mode 2 activation config inputs
  mode2BatchSize = 50;
  mode2IntervalMinutes = 5; // display in minutes; send as seconds
  mode2ReleaseMode: 'auto' | 'manual' = 'auto';
  mode2FirstReleaseAt = ''; // datetime-local value, read as Pacific; optional
  mode2FirstReleaseError = '';
  mode2StayOnMinutes: number | null = null;
  mode2StayOnError = '';

  readonly stayOnChoices = STAY_ON_CHOICES;
  readonly pacificTime = pacificTime;
  readonly pacificDayTime = pacificDayTime;

  schedules: Mode2Schedule[] = [];
  runs: Mode2Run[] = [];
  scheduleEditing = false;

  queues: QueueSummary[] = [];
  expandedMetrics: Record<string, QueueMetrics | null> = {};
  loadingMetrics: Record<string, boolean> = {};
  actionInProgress: Record<string, boolean> = {};

  showCreateForm = false;
  createForm: UntypedFormGroup = new UntypedFormGroup({
    collectionId: new UntypedFormControl('', Validators.required),
    activityType: new UntypedFormControl('', Validators.required),
    activityId: new UntypedFormControl('', Validators.required),
    openingTimes: new UntypedFormArray([]),
  });
  creating = false;

  constructor(
    private wrService: WaitingRoomAdminService,
    private toastService: ToastService,
    private modalService: BsModalService,
  ) {}

  async ngOnInit(): Promise<void> {
    await this.load();
    this.loading = false;
  }

  async load(): Promise<void> {
    await Promise.all([this.loadQueues(), this.loadSchedules()]);
  }

  async loadQueues(): Promise<void> {
    try {
      this.queues = await this.wrService.listQueues();
      this.mode2Queue = await this.wrService.getMode2Queue();
      this.mode2Active = this.mode2Queue !== null;
    } catch {
      this.toastService.addMessage('Failed to load queues', 'Error', ToastTypes.ERROR);
    }
  }

  async loadSchedules(): Promise<void> {
    try {
      ({ schedules: this.schedules, runs: this.runs } = await this.wrService.listSchedules());
    } catch {
      this.toastService.addMessage('Failed to load Mode 2 schedules', 'Error', ToastTypes.ERROR);
    }
  }

  // ── Mode 2 ────────────────────────────────────────────────────────────────

  async toggleMode2(): Promise<void> {
    const next = !this.mode2Active;
    let firstReleaseAt: string | undefined;
    if (next) {
      this.mode2FirstReleaseError = this.firstReleaseError();
      this.mode2StayOnError = this.mode2StayOnMinutes ? '' : 'Choose how long Mode 2 stays on.';
      if (this.mode2FirstReleaseError || this.mode2StayOnError) return;
      firstReleaseAt = this.firstReleaseIso();
    }
    const firstReleaseNote = firstReleaseAt ? ` The first batch goes out at ${pacificDayTime(firstReleaseAt)}.` : '';
    const offNote = ` It turns off at ${pacificDayTime(this.manualOffAt())} (Pacific).`;
    const overlap = next ? facilityOverlapWarning(countFacilityOverlaps(this.queues, Date.now(), Date.parse(this.manualOffAt())), true) : '';
    const overlapNote = overlap ? ` ${overlap}` : '';
    const scheduleNote = this.schedules.some(s => s.enabled) ? ' Scheduled runs still happen.' : '';
    const modalRef = this.modalService.show(ConfirmationModalComponent, {
      initialState: {
        title: next ? 'Activate Full-Site Gating (Mode 2)' : 'Deactivate Full-Site Gating',
        body: next
          ? `All visitors without an admission token will be queued. Batches of ${this.mode2BatchSize} will be admitted every ${this.mode2IntervalMinutes} minute(s).${firstReleaseNote}${offNote}${overlapNote} Activate?`
          : `Normal browsing will resume.${scheduleNote} Deactivate Mode 2?`,
        confirmText: next ? 'Activate' : 'Deactivate',
        confirmClass: next ? 'btn btn-warning' : 'btn btn-primary',
      },
    });
    modalRef.content?.confirmButton.subscribe(async () => {
      modalRef.hide();
      this.mode2Saving = true;
      try {
        const result = await this.wrService.toggleMode2(next, next ? {
          batchSize: this.mode2BatchSize,
          // The interval field is hidden in manual mode, so a cleared one must not fail validation there.
          releaseIntervalSeconds: (this.mode2ReleaseMode === 'manual' ? this.mode2IntervalMinutes || 5 : this.mode2IntervalMinutes) * 60,
          releaseMode: this.mode2ReleaseMode,
          firstReleaseAt,
          stayOnMinutes: this.mode2StayOnMinutes!,
        } : undefined);
        this.mode2Active = next;
        this.mode2FirstReleaseAt = '';
        this.mode2StayOnMinutes = null;
        if (next && result?.queueId) {
          // Reload to get the fresh Mode 2 queue record
          this.mode2Queue = await this.wrService.getMode2Queue();
        } else {
          this.mode2Queue = null;
        }
        this.toastService.addMessage(
          next ? 'Mode 2 activated — all traffic queued' : 'Mode 2 deactivated',
          'Success',
          ToastTypes.SUCCESS,
        );
        await this.loadQueues();
      } catch {
        this.toastService.addMessage('Failed to toggle Mode 2', 'Error', ToastTypes.ERROR);
      } finally {
        this.mode2Saving = false;
      }
    });
  }

  /** Error text for the "First release at" input, or '' when empty (optional) or valid. */
  firstReleaseError(): string {
    const iso = this.firstReleaseIso();
    if (this.mode2ReleaseMode !== 'auto' || !this.mode2FirstReleaseAt) return '';
    if (!iso) return 'Enter a valid date and time.';
    const ms = Date.parse(iso) - Date.now();
    if (ms <= 0) return 'The first release time must be in the future.';
    if (ms > MODE2_MAX_FIRST_RELEASE_MS) return 'The first release time must be within 24 hours.';
    return '';
  }

  /** ISO form of the "First release at" input; undefined when unset, invalid or in manual mode. */
  firstReleaseIso(): string | undefined {
    if (this.mode2ReleaseMode !== 'auto' || !this.mode2FirstReleaseAt) return undefined;
    return pacificLocalToIso(this.mode2FirstReleaseAt);
  }

  /** ISO time a manual Activate now would turn off: first release (or now) plus "Stay on for". */
  manualOffAt(): string {
    if (!this.mode2StayOnMinutes) return '';
    const from = Date.parse(this.firstReleaseIso() ?? '') || Date.now();
    return new Date(from + this.mode2StayOnMinutes * 60_000).toISOString();
  }

  /** The earliest upcoming run of an enabled schedule, in words; '' when none. */
  nextScheduledText(): string {
    const next = this.schedules
      .filter(s => s.enabled && s.nextOnAt)
      .sort((a, b) => a.nextOnAt!.localeCompare(b.nextOnAt!))[0];
    return next ? nextRunText(next) : '';
  }

  /** Name of the schedule that turned on the active Mode 2, or '' when it was turned on by hand. */
  activeScheduleTitle(): string {
    const id = this.mode2Queue?.scheduleId;
    if (!id) return '';
    const s = this.schedules.find(x => x.scheduleId === id);
    return s ? scheduleTitle(s) : 'a deleted schedule';
  }

  /** When the schedule turned Mode 2 on today, from its run item; '' when not recorded. */
  activeScheduleOnAt(): string {
    const id = this.mode2Queue?.scheduleId;
    const run = this.runs.find(r => r.scheduleId === id && r.date === pacificToday() && r.on?.result === 'ok');
    return pacificTime(run?.on?.at, true);
  }

  /** Last batch release, Pacific; lastReleasedAt is unix seconds. */
  lastReleaseText(): string {
    const at = this.mode2Queue?.lastReleasedAt;
    return at ? pacificDayTime(new Date(at * 1000).toISOString()) : '';
  }

  /** "1 hour after first release", from the active queue's times; '' without a first release. */
  activeStayOnText(): string {
    const q = this.mode2Queue;
    if (!q?.autoOffAt || !q.firstReleaseAt) return '';
    const minutes = Math.round((Date.parse(q.autoOffAt) - Date.parse(q.firstReleaseAt)) / 60_000);
    return minutes > 0 ? `${stayOnLabel(minutes)} after first release` : '';
  }

  /** True while the active Mode 2 queue still has a first release time ahead. */
  isFirstReleasePending(): boolean {
    const at = this.mode2Queue?.firstReleaseAt;
    return !!at && Date.parse(at) > Date.now();
  }

  // ── Mode 2 manual release ─────────────────────────────────────────────────

  async releaseMode2(): Promise<void> {
    this.mode2Releasing = true;
    try {
      const { admitted } = await this.wrService.releaseMode2Batch();
      this.toastService.addMessage(
        admitted > 0 ? `Released ${admitted} user(s)` : 'No users admitted (queue empty or all slots filled)',
        'Success',
        ToastTypes.SUCCESS,
      );
      this.mode2Queue = await this.wrService.getMode2Queue();
    } catch {
      this.toastService.addMessage('Failed to release batch', 'Error', ToastTypes.ERROR);
    } finally {
      this.mode2Releasing = false;
    }
  }

  // ── Metrics ───────────────────────────────────────────────────────────────

  async toggleMetrics(queueId: string): Promise<void> {
    if (this.expandedMetrics[queueId] !== undefined) {
      delete this.expandedMetrics[queueId];
      return;
    }
    this.loadingMetrics[queueId] = true;
    try {
      this.expandedMetrics[queueId] = await this.wrService.getQueueMetrics(queueId);
    } catch {
      this.toastService.addMessage('Failed to load metrics', 'Error', ToastTypes.ERROR);
      this.expandedMetrics[queueId] = null;
    } finally {
      delete this.loadingMetrics[queueId];
    }
  }

  isMetricsExpanded(queueId: string): boolean {
    return this.expandedMetrics[queueId] !== undefined;
  }

  // ── Close queue ───────────────────────────────────────────────────────────

  async closeQueue(queue: QueueSummary): Promise<void> {
    const modalRef = this.modalService.show(ConfirmationModalComponent, {
      initialState: {
        title: 'Force-Close Queue',
        body: `Close "${this.formatQueueId(queue.queueId)}"? All waiting users will be marked abandoned.`,
        confirmText: 'Close Queue',
        confirmClass: 'btn btn-warning',
      },
    });
    modalRef.content?.confirmButton.subscribe(async () => {
      modalRef.hide();
      this.actionInProgress[queue.queueId] = true;
      try {
        await this.wrService.closeQueue(queue.queueId);
        queue.queueStatus = 'closed';
        this.toastService.addMessage('Queue closed', 'Success', ToastTypes.SUCCESS);
      } catch {
        this.toastService.addMessage('Failed to close queue', 'Error', ToastTypes.ERROR);
      } finally {
        delete this.actionInProgress[queue.queueId];
      }
    });
  }

  // ── Delete queue ──────────────────────────────────────────────────────────

  async deleteQueue(queue: QueueSummary): Promise<void> {
    const modalRef = this.modalService.show(ConfirmationModalComponent, {
      initialState: {
        title: 'Delete Queue',
        body: `Permanently delete "${this.formatQueueId(queue.queueId)}" and all its entries?`,
        confirmText: 'Delete',
        confirmClass: 'btn btn-danger',
      },
    });
    modalRef.content?.confirmButton.subscribe(async () => {
      modalRef.hide();
      this.actionInProgress[queue.queueId] = true;
      try {
        await this.wrService.deleteQueue(queue.queueId);
        this.queues = this.queues.filter(q => q.queueId !== queue.queueId);
        delete this.expandedMetrics[queue.queueId];
        this.toastService.addMessage('Queue deleted', 'Success', ToastTypes.SUCCESS);
      } catch {
        this.toastService.addMessage('Failed to delete queue', 'Error', ToastTypes.ERROR);
      } finally {
        delete this.actionInProgress[queue.queueId];
      }
    });
  }

  // ── Create queue form ─────────────────────────────────────────────────────

  get openingTimesArray(): UntypedFormArray {
    return this.createForm.get('openingTimes') as UntypedFormArray;
  }

  addOpeningTimeRow(): void {
    this.openingTimesArray.push(new UntypedFormGroup({
      startDate: new UntypedFormControl('', Validators.required),
      openingTime: new UntypedFormControl('', Validators.required),
    }));
  }

  removeOpeningTimeRow(i: number): void {
    this.openingTimesArray.removeAt(i);
  }

  toggleCreateForm(): void {
    this.showCreateForm = !this.showCreateForm;
    if (this.showCreateForm && this.openingTimesArray.length === 0) {
      this.addOpeningTimeRow();
    }
  }

  async submitCreate(): Promise<void> {
    if (this.createForm.invalid) {
      this.createForm.markAllAsTouched();
      return;
    }
    this.creating = true;
    try {
      const v = this.createForm.value;
      const openingTimes: OpeningTimeEntry[] = v.openingTimes.map((row: any) => ({
        startDate: row.startDate,
        openingTime: new Date(row.openingTime).toISOString(),
      }));
      const result = await this.wrService.createQueues({
        collectionId: v.collectionId,
        activityType: v.activityType,
        activityId: v.activityId,
        openingTimes,
      });
      if (result.created.length) {
        this.toastService.addMessage(
          `Created ${result.created.length} queue(s)${result.errors.length ? `, ${result.errors.length} error(s)` : ''}`,
          'Success', ToastTypes.SUCCESS,
        );
      }
      if (result.errors.length) {
        this.toastService.addMessage(
          result.errors.map((e: any) => `${e.startDate}: ${e.reason}`).join('; '),
          'Error', ToastTypes.ERROR,
        );
      }
      this.createForm.reset();
      this.openingTimesArray.clear();
      this.showCreateForm = false;
      await this.load();
    } catch (err: any) {
      this.toastService.addMessage(err?.message || 'Failed to create queues', 'Error', ToastTypes.ERROR);
    } finally {
      this.creating = false;
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  formatQueueId(queueId: string): string {
    return queueId.replace(/^QUEUE#/, '').replace(/#/g, ' / ');
  }

  statusBadgeClass(status: string): string {
    return {
      'pre-open': 'bg-info text-dark',
      randomizing: 'bg-warning text-dark',
      releasing: 'bg-success',
      closed: 'bg-secondary',
    }[status] ?? 'bg-secondary';
  }

  canClose(status: string): boolean {
    return ['pre-open', 'randomizing', 'releasing'].includes(status);
  }

  formatTs(unix: number): string {
    if (!unix) return '—';
    return new Date(unix * 1000).toLocaleString();
  }

  formatIso(iso: string): string {
    if (!iso) return '—';
    return new Date(iso).toLocaleString();
  }

  trackByQueueId(_: number, q: QueueSummary): string {
    return q.queueId;
  }
}
