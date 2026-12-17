import { Injectable } from '@angular/core';
import { lastValueFrom } from 'rxjs';
import { ApiService } from './api.service';

export interface QueueSummary {
  queueId: string;
  queueStatus: 'pre-open' | 'randomizing' | 'releasing' | 'closed';
  openingTime: string;
  totalEntries: number;
  admittedCount: number;
  updatedAt: number;
  abandonedCount?: number;
  // Mode 2 extra fields
  batchSize?: number;
  releaseIntervalSeconds?: number;
  releaseMode?: 'auto' | 'manual';
  lastReleasedAt?: number;
  firstReleaseAt?: string; // ISO 8601
  autoOffAt?: string; // ISO 8601
  scheduleId?: string;
}

export interface QueueMetrics extends QueueSummary {
  counts: {
    waiting: number;
    admitting: number;
    admitted: number;
    expired: number;
    abandoned: number;
  };
}

export interface OpeningTimeEntry {
  startDate: string;   // YYYY-MM-DD
  openingTime: string; // ISO 8601
}

export interface CreateQueuesPayload {
  collectionId: string;
  activityType: string;
  activityId: string;
  openingTimes: OpeningTimeEntry[];
}

export interface Mode2Options {
  batchSize?: number;
  releaseIntervalSeconds?: number;
  releaseMode?: 'auto' | 'manual';
  firstReleaseAt?: string; // ISO 8601
  stayOnMinutes?: number;
}

/** Editable schedule fields; dates YYYY-MM-DD and times HH:MM, Pacific. */
export interface Mode2ScheduleInput {
  kind: 'once' | 'daily';
  date?: string;
  startDate?: string;
  endDate?: string | null;
  skipDates?: string[];
  onAt: string;
  firstReleaseAt?: string;
  stayOnMinutes: number;
  batchSize: number;
  releaseIntervalSeconds: number;
  releaseMode: 'auto' | 'manual';
  enabled: boolean;
}

export interface Mode2Schedule extends Mode2ScheduleInput {
  scheduleId: string;
  createdBy?: string;
  updatedBy?: string;
  createdAt?: string;
  updatedAt: string;
  nextOnAt?: string | null;
  nextOffAt?: string | null;
}

export interface Mode2RunStep {
  result: 'ok' | 'skipped' | 'failed';
  message?: string;
  at?: string;
}

export interface Mode2Run {
  date: string;
  scheduleId: string;
  queueId?: string;
  on: Mode2RunStep | null;
  off: Mode2RunStep | null;
}

const SCHEDULES_PATH = 'waiting-room/mode2/schedules';

export type Offering = 'dayuse' | 'backcountry';

export const OFFERING_NAMES: Record<Offering, string> = { dayuse: 'Day use', backcountry: 'Backcountry' };

// Day use kept its id from before Mode 2 was per offering, hence "global".
const MODE2_QUEUE_PREFIX: Record<Offering, string> = {
  dayuse: 'QUEUE#MODE2#global#',
  backcountry: 'QUEUE#MODE2#backcountry#',
};

/** The API's rule: backcountryCamp is backcountry, every other activity type is day use. */
export function offeringFor(activityType: string): Offering {
  return activityType === 'backcountryCamp' ? 'backcountry' : 'dayuse';
}

/** The offering's active (releasing) Mode 2 queue in `queues`, or null. */
export function findMode2Queue(queues: QueueSummary[], offering: Offering): QueueSummary | null {
  return queues.find(q => q.queueId.startsWith(MODE2_QUEUE_PREFIX[offering]) && q.queueStatus === 'releasing') ?? null;
}

@Injectable({ providedIn: 'root' })
export class WaitingRoomAdminService {
  constructor(private apiService: ApiService) {}

  async listQueues(): Promise<QueueSummary[]> {
    const resp: any = await lastValueFrom(this.apiService.get('waiting-room/queues'));
    return resp?.data?.queues ?? [];
  }

  async createQueues(payload: CreateQueuesPayload): Promise<{ created: any[]; errors: any[] }> {
    const resp: any = await lastValueFrom(this.apiService.post('waiting-room/queues', payload));
    return resp?.data ?? { created: [], errors: [] };
  }

  async closeQueue(queueId: string): Promise<void> {
    await lastValueFrom(this.apiService.post(`waiting-room/queues/${encodeURIComponent(queueId)}/close`, {}));
  }

  async deleteQueue(queueId: string): Promise<void> {
    await lastValueFrom(this.apiService.delete(`waiting-room/queues/${encodeURIComponent(queueId)}`));
  }

  async getQueueMetrics(queueId: string): Promise<QueueMetrics> {
    const resp: any = await lastValueFrom(this.apiService.get(`waiting-room/queues/${encodeURIComponent(queueId)}/metrics`));
    return resp?.data;
  }

  async toggleMode2(offering: Offering, active: boolean, options?: Mode2Options): Promise<any> {
    const payload: any = { active, offering };
    if (active && options) {
      if (options.batchSize != null) payload.batchSize = options.batchSize;
      if (options.releaseIntervalSeconds != null) payload.releaseIntervalSeconds = options.releaseIntervalSeconds;
      if (options.releaseMode != null) payload.releaseMode = options.releaseMode;
      if (options.firstReleaseAt) payload.firstReleaseAt = options.firstReleaseAt;
      if (options.stayOnMinutes != null) payload.stayOnMinutes = options.stayOnMinutes;
    }
    const resp: any = await lastValueFrom(this.apiService.post('waiting-room/mode2', payload));
    return resp?.data;
  }

  /** Manually release one batch from the offering's active Mode 2 queue. Returns admitted count. */
  async releaseMode2Batch(offering: Offering): Promise<{ admitted: number }> {
    const resp: any = await lastValueFrom(this.apiService.post('waiting-room/mode2/release', { offering }));
    return { admitted: resp?.data?.admitted ?? 0 };
  }

  async listSchedules(offering: Offering): Promise<{ schedules: Mode2Schedule[]; runs: Mode2Run[] }> {
    const resp: any = await lastValueFrom(this.apiService.get(SCHEDULES_PATH, { offering }));
    return { schedules: resp?.data?.schedules ?? [], runs: resp?.data?.runs ?? [] };
  }

  async createSchedule(offering: Offering, input: Mode2ScheduleInput): Promise<Mode2Schedule> {
    const resp: any = await lastValueFrom(this.apiService.post(SCHEDULES_PATH, { ...input, offering }));
    return resp?.data?.schedule;
  }

  /** `updatedAt` is the value last read; a stale one gets a 409 from the API. */
  async updateSchedule(scheduleId: string, input: Mode2ScheduleInput & { updatedAt: string }): Promise<Mode2Schedule> {
    const resp: any = await lastValueFrom(this.apiService.put(`${SCHEDULES_PATH}/${encodeURIComponent(scheduleId)}`, input));
    return resp?.data?.schedule;
  }

  async deleteSchedule(scheduleId: string): Promise<void> {
    await lastValueFrom(this.apiService.delete(`${SCHEDULES_PATH}/${encodeURIComponent(scheduleId)}`));
  }
}
