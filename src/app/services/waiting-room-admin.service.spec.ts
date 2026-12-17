import { of } from 'rxjs';
import { WaitingRoomAdminService, findMode2Queue } from './waiting-room-admin.service';

describe('WaitingRoomAdminService.toggleMode2', () => {
  let post: jest.Mock;
  let service: WaitingRoomAdminService;

  beforeEach(() => {
    post = jest.fn().mockReturnValue(of({ data: { queueId: 'QUEUE#MODE2' } }));
    service = new WaitingRoomAdminService({ post } as any);
  });

  const options = { batchSize: 50, releaseIntervalSeconds: 300, releaseMode: 'auto' as const };

  it('sends firstReleaseAt when given', async () => {
    const firstReleaseAt = '2026-12-01T15:03:00.000Z';
    await service.toggleMode2('dayuse', true, { ...options, firstReleaseAt });
    expect(post).toHaveBeenCalledWith('waiting-room/mode2', { active: true, offering: 'dayuse', ...options, firstReleaseAt });
  });

  it('omits firstReleaseAt when not given', async () => {
    await service.toggleMode2('dayuse', true, options);
    expect(post.mock.calls[0][1]).toEqual({ active: true, offering: 'dayuse', ...options });
    expect(post.mock.calls[0][1]).not.toHaveProperty('firstReleaseAt');
  });

  it('sends stayOnMinutes when given', async () => {
    await service.toggleMode2('dayuse', true, { ...options, stayOnMinutes: 120 });
    expect(post).toHaveBeenCalledWith('waiting-room/mode2', { active: true, offering: 'dayuse', ...options, stayOnMinutes: 120 });
  });

  it('sends only active when deactivating', async () => {
    await service.toggleMode2('dayuse', false, { ...options, firstReleaseAt: '2026-12-01T15:03:00.000Z' });
    expect(post.mock.calls[0][1]).toEqual({ active: false, offering: 'dayuse' });
  });

  it('sends the offering it is given', async () => {
    await service.toggleMode2('backcountry', false);
    expect(post.mock.calls[0][1]).toEqual({ active: false, offering: 'backcountry' });
  });
});

describe('WaitingRoomAdminService Mode 2 queue and release', () => {
  const queue = (queueId: string, queueStatus = 'releasing') => ({ queueId, queueStatus }) as any;
  let api: any;
  let service: WaitingRoomAdminService;

  beforeEach(() => {
    api = {
      get: jest.fn().mockReturnValue(of({ data: { queues: [
        queue('QUEUE#MODE2#backcountry#1#2026-12-16', 'closed'),
        queue('QUEUE#MODE2#backcountry#1#2026-12-17'),
        queue('QUEUE#MODE2#global#1#2026-12-17'),
      ] } })),
      post: jest.fn().mockReturnValue(of({ data: { admitted: 3 } })),
    };
    service = new WaitingRoomAdminService(api);
  });

  it("finds each offering's releasing Mode 2 queue by its prefix", async () => {
    const queues = await service.listQueues();
    expect(findMode2Queue(queues, 'dayuse')?.queueId).toBe('QUEUE#MODE2#global#1#2026-12-17');
    expect(findMode2Queue(queues, 'backcountry')?.queueId).toBe('QUEUE#MODE2#backcountry#1#2026-12-17');
  });

  it('finds none when only the other offering is on', () => {
    expect(findMode2Queue([queue('QUEUE#MODE2#global#1#2026-12-17')], 'backcountry')).toBeNull();
  });

  it('releases a batch for the offering it is given', async () => {
    await expect(service.releaseMode2Batch('backcountry')).resolves.toEqual({ admitted: 3 });
    expect(api.post).toHaveBeenCalledWith('waiting-room/mode2/release', { offering: 'backcountry' });
  });
});

describe('WaitingRoomAdminService schedules', () => {
  const schedule = { scheduleId: 'abc 1', updatedAt: '2026-12-16T20:00:00.000Z' };
  const input = {
    kind: 'daily' as const, startDate: '2026-12-17', endDate: null, skipDates: [], onAt: '06:55',
    firstReleaseAt: '07:01', stayOnMinutes: 60, batchSize: 100, releaseIntervalSeconds: 300,
    releaseMode: 'auto' as const, enabled: true,
  };
  let api: any;
  let service: WaitingRoomAdminService;

  beforeEach(() => {
    api = {
      get: jest.fn().mockReturnValue(of({ data: { schedules: [schedule], runs: [{ date: '2026-12-16' }] } })),
      post: jest.fn().mockReturnValue(of({ data: { schedule } })),
      put: jest.fn().mockReturnValue(of({ data: { schedule } })),
      delete: jest.fn().mockReturnValue(of({})),
    };
    service = new WaitingRoomAdminService(api);
  });

  it('lists schedules and runs from resp.data', async () => {
    await expect(service.listSchedules('backcountry')).resolves.toEqual({ schedules: [schedule], runs: [{ date: '2026-12-16' }] });
    expect(api.get).toHaveBeenCalledWith('waiting-room/mode2/schedules', { offering: 'backcountry' });
  });

  it('lists empty arrays when the API sends none', async () => {
    api.get.mockReturnValue(of({ data: {} }));
    await expect(service.listSchedules('dayuse')).resolves.toEqual({ schedules: [], runs: [] });
  });

  it('creates with a POST for the offering and returns the schedule', async () => {
    await expect(service.createSchedule('backcountry', input)).resolves.toBe(schedule);
    expect(api.post).toHaveBeenCalledWith('waiting-room/mode2/schedules', { ...input, offering: 'backcountry' });
  });

  it('updates with a PUT to the encoded id, sending updatedAt', async () => {
    const body = { ...input, updatedAt: schedule.updatedAt };
    await expect(service.updateSchedule('abc 1', body)).resolves.toBe(schedule);
    expect(api.put).toHaveBeenCalledWith('waiting-room/mode2/schedules/abc%201', body);
  });

  it('deletes by encoded id', async () => {
    await service.deleteSchedule('abc 1');
    expect(api.delete).toHaveBeenCalledWith('waiting-room/mode2/schedules/abc%201');
  });
});
