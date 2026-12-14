/** Clinic timezone helpers. Manila is UTC+8 with no DST, so a fixed offset is exact. */
export const MANILA_OFFSET_MIN = 8 * 60;

export function nowIso(): string {
  return new Date().toISOString();
}

/** Today's calendar date in Manila, YYYY-MM-DD. */
export function manilaToday(now = new Date()): string {
  return manilaDate(now);
}

/** Calendar date in Manila for a Date or ISO string. */
export function manilaDate(d: Date | string): string {
  const t = typeof d === "string" ? new Date(d) : d;
  return new Date(t.getTime() + MANILA_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** Convert a Manila local date + HH:MM to an ISO UTC string. */
export function manilaToUtcIso(date: string, hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const ms = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h, m) - MANILA_OFFSET_MIN * 60_000;
  return new Date(ms).toISOString();
}

export function addDays(date: string, days: number): string {
  const ms = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}
