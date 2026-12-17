import { DateTime } from 'luxon';

// Fixed offset, not America/Vancouver: zone data in browsers may lag BC's permanent daylight time.
const PACIFIC = 'UTC-7';

export const STAY_ON_CHOICES = [
  { minutes: 30, label: '30 minutes' },
  { minutes: 60, label: '1 hour' },
  { minutes: 120, label: '2 hours' },
  { minutes: 180, label: '3 hours' },
];

export function stayOnLabel(minutes: number | null | undefined): string {
  if (!minutes) return '';
  const choice = STAY_ON_CHOICES.find(c => c.minutes === minutes);
  if (choice) return choice.label;
  return minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} minutes`;
}

/** Today's Pacific date, YYYY-MM-DD. */
export function pacificToday(now: Date = new Date()): string {
  return DateTime.fromJSDate(now).setZone(PACIFIC).toFormat('yyyy-LL-dd');
}

/** Pacific wall-clock minutes since midnight right now. */
export function pacificNowMinutes(now: Date = new Date()): number {
  const d = DateTime.fromJSDate(now).setZone(PACIFIC);
  return d.hour * 60 + d.minute;
}

/** "YYYY-MM-DDTHH:mm" read as Pacific → ISO UTC; undefined when invalid. */
export function pacificLocalToIso(value: string): string | undefined {
  const d = DateTime.fromISO(value, { zone: PACIFIC });
  return d.isValid ? d.toUTC().toISO() ?? undefined : undefined;
}

/** ISO → Pacific "HH:mm" (or "HH:mm:ss" with seconds). */
export function pacificTime(iso: string | null | undefined, seconds = false): string {
  if (!iso) return '';
  const d = DateTime.fromISO(iso).setZone(PACIFIC);
  return d.isValid ? d.toFormat(seconds ? 'HH:mm:ss' : 'HH:mm') : '';
}

/** ISO → Pacific "YYYY-MM-DD". */
export function pacificDateOf(iso: string): string {
  return DateTime.fromISO(iso).setZone(PACIFIC).toFormat('yyyy-LL-dd');
}

/** "YYYY-MM-DD" → "Thu Dec 17". */
export function dayLabel(ymd: string | null | undefined): string {
  if (!ymd) return '';
  const d = DateTime.fromISO(ymd, { zone: PACIFIC });
  return d.isValid ? d.toFormat('ccc LLL d', { locale: 'en-CA' }) : ymd;
}

/** ISO → "07:01" when it falls on today's Pacific date, else "Thu Dec 17 07:01". */
export function pacificDayTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const date = pacificDateOf(iso);
  return date === pacificToday(now) ? pacificTime(iso) : `${dayLabel(date)} ${pacificTime(iso)}`;
}

/** "HH:MM" → minutes since midnight; NaN when malformed. */
export function hmToMinutes(hm: string | null | undefined): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

/** Minutes since midnight → "HH:MM". */
export function minutesToHm(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
