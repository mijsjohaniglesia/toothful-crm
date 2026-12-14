/** Shared types and Manila date helpers for the calendar pages. */

export type Status = "booked" | "confirmed" | "done" | "no_show" | "cancelled";

export interface Appt {
  id: number;
  patient_id: number;
  starts_at: string;
  duration_min: number;
  procedure: string | null;
  notes: string | null;
  status: Status;
  status_changed_at: string | null;
  first_name: string;
  last_name: string;
  mobile: string | null;
  email?: string | null;
}

export interface DayHours { open: string; close: string; closed: boolean }
export interface ClinicHours {
  mon: DayHours; tue: DayHours; wed: DayHours; thu: DayHours; fri: DayHours; sat: DayHours; sun: DayHours;
  lunch: { start: string; end: string } | null;
}
export interface CalConfig { hours: ClinicHours; appointment_default_min: number }

export const STATUS_LABEL: Record<Status, string> = {
  booked: "Booked", confirmed: "Confirmed", done: "Done", no_show: "No-show", cancelled: "Cancelled",
};
export const STATUS_TONE: Record<Status, "blue" | "teal" | "green" | "red" | undefined> = {
  booked: "blue", confirmed: "teal", done: "green", no_show: "red", cancelled: undefined,
};

export const PROCEDURES = [
  "Check-up", "Cleaning (oral prophylaxis)", "Filling", "Extraction", "Root canal", "Crown",
  "Dentures", "Braces adjustment", "Whitening", "X-ray", "Consultation",
];

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const OFFSET_MS = 8 * 3600_000;

export function dayHours(hours: ClinicHours, date: string): DayHours {
  return hours[DAY_KEYS[new Date(`${date}T00:00:00Z`).getUTCDay()]];
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Monday of the week that holds `date`. */
export function weekStart(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

export function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function minToHhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** Manila date (YYYY-MM-DD) of an ISO instant. */
export function isoDate(iso: string): string {
  return new Date(Date.parse(iso) + OFFSET_MS).toISOString().slice(0, 10);
}

/** Manila HH:MM of an ISO instant. */
export function isoHhmm(iso: string): string {
  return new Date(Date.parse(iso) + OFFSET_MS).toISOString().slice(11, 16);
}

/** Start of a Manila day as ISO UTC. */
export function dayStartIso(date: string): string {
  return new Date(`${date}T00:00:00+08:00`).toISOString();
}

export function hourLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

export function dayLabel(date: string, opts: Intl.DateTimeFormatOptions): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-PH", { timeZone: "UTC", ...opts });
}
