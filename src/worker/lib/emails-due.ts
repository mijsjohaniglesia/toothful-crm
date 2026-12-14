/**
 * "Who is due now" for the email automations. Pure functions: the cron fetches candidate rows with
 * wide SQL filters, and these functions decide exactly who gets which email right now.
 * All calendar logic is in Manila time (UTC+8, no DST). Owned by session D.
 */
import { addDays, manilaDate } from "./time";
import { firstWord, longDate, manilaTime, type Automation, type MergeVars } from "./emails-templates";

const HOUR = 3600_000;

/** Day emails (recall, birthday, check-in, lead follow-up, promo) go out only 08:00–19:59 Manila. */
export const DAY_START_HOUR = 8;
export const DAY_END_HOUR = 20;

export function manilaHour(now: Date): number {
  return new Date(now.getTime() + 8 * HOUR).getUTCHours();
}

export function isDaytime(now: Date): boolean {
  const h = manilaHour(now);
  return h >= DAY_START_HOUR && h < DAY_END_HOUR;
}

export interface PatientContact {
  patient_id: number;
  first_name: string;
  last_name: string;
  email: string | null;
  email_consent: number;
  email_unsubscribed_at: string | null;
  unsubscribe_token: string | null;
}

export interface Due {
  automation: Automation;
  dedupeKey: string;
  to: string;
  patientId?: number;
  leadId?: number;
  /** patients.unsubscribe_token; for leads the cron looks up a token by email. */
  unsubToken?: string | null;
  vars: MergeVars;
}

export function validEmail(e: string | null | undefined): e is string {
  return !!e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());
}

/** Consent given, not unsubscribed, real-looking address. */
export function canEmailPatient(p: PatientContact): boolean {
  return validEmail(p.email) && Number(p.email_consent) === 1 && !p.email_unsubscribed_at;
}

function patientDue(p: PatientContact, automation: Automation, dedupeKey: string, vars: MergeVars): Due {
  return {
    automation, dedupeKey, to: p.email!.trim(), patientId: p.patient_id, unsubToken: p.unsubscribe_token,
    vars: { first_name: p.first_name, patient_name: `${p.first_name} ${p.last_name}`.trim(), ...vars },
  };
}

// ---------- appointment reminders ----------
export interface ApptRow extends PatientContact {
  appt_id: number;
  starts_at: string;
  status: string;
}

/**
 * 24 h reminder: from 24 h before the start until the 2 h reminder takes over (or until the start
 * when the 2 h reminder is off). 2 h reminder: from 2 h before until the start.
 */
export function dueAppointmentReminders(
  rows: ApptRow[], now: Date, on: { reminder24: boolean; reminder2h: boolean }, sent: Set<string>,
): Due[] {
  const out: Due[] = [];
  const t = now.getTime();
  for (const r of rows) {
    if (r.status !== "booked" && r.status !== "confirmed") continue;
    if (!canEmailPatient(r)) continue;
    const start = new Date(r.starts_at).getTime();
    if (!(start > t)) continue;
    const vars = { date: longDate(manilaDate(r.starts_at)), time: manilaTime(r.starts_at) };
    const in2h = start - t <= 2 * HOUR;
    if (on.reminder2h && in2h) {
      const key = `appointment_reminder_2h:appt:${r.appt_id}:${r.starts_at}`;
      if (!sent.has(key)) out.push(patientDue(r, "appointment_reminder_2h", key, vars));
      continue;
    }
    if (on.reminder24 && start - t <= 24 * HOUR) {
      const key = `appointment_reminder:appt:${r.appt_id}:${r.starts_at}`;
      if (!sent.has(key)) out.push(patientDue(r, "appointment_reminder", key, vars));
    }
  }
  return out;
}

// ---------- no-show ----------
export interface NoShowRow extends PatientContact {
  appt_id: number;
  starts_at: string;
  status: string;
  status_changed_at: string | null;
}

/** Same Manila day the appointment was marked no-show. */
export function dueNoShows(rows: NoShowRow[], now: Date, sent: Set<string>): Due[] {
  const today = manilaDate(now);
  const out: Due[] = [];
  for (const r of rows) {
    if (r.status !== "no_show" || !canEmailPatient(r)) continue;
    if (manilaDate(r.status_changed_at ?? r.starts_at) !== today) continue;
    const key = `no_show:appt:${r.appt_id}`;
    if (sent.has(key)) continue;
    out.push(patientDue(r, "no_show", key, { date: longDate(manilaDate(r.starts_at)), time: manilaTime(r.starts_at) }));
  }
  return out;
}

// ---------- post-treatment check-in ----------
export interface VisitRow extends PatientContact {
  visit_date: string;
}

/** 1 day after the visit (daytime). A missed day is caught up on day 2, never later. */
export function duePostTreatment(rows: VisitRow[], now: Date, sent: Set<string>): Due[] {
  if (!isDaytime(now)) return [];
  const today = manilaDate(now);
  const okDates = new Set([addDays(today, -1), addDays(today, -2)]);
  const out: Due[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (!okDates.has(r.visit_date) || !canEmailPatient(r)) continue;
    const key = `post_treatment:patient:${r.patient_id}:${r.visit_date}`;
    if (sent.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(patientDue(r, "post_treatment", key, { date: longDate(r.visit_date) }));
  }
  return out;
}

// ---------- recall ----------
export interface RecallRow extends PatientContact {
  recall_date: string;
  status: string;
  /** 1 when the patient has an upcoming booked/confirmed appointment, or a done one since the recall date. */
  has_booking: number;
}

/**
 * Recall: on the recall date (caught up for 6 more days). Second note: 7 days after the recall date
 * (caught up for 6 more days). Both skip patients who already booked, and inactive patients.
 */
export function dueRecalls(
  rows: RecallRow[], now: Date, on: { recall: boolean; followup: boolean }, sent: Set<string>,
): Due[] {
  if (!isDaytime(now)) return [];
  const today = manilaDate(now);
  const out: Due[] = [];
  for (const r of rows) {
    if (!r.recall_date || Number(r.has_booking) === 1) continue;
    if (r.status === "inactive" || r.status === "lead") continue;
    if (!canEmailPatient(r)) continue;
    const vars = { date: longDate(r.recall_date) };
    if (on.recall && today >= r.recall_date && today <= addDays(r.recall_date, 6)) {
      const key = `recall:patient:${r.patient_id}:${r.recall_date}`;
      if (!sent.has(key)) out.push(patientDue(r, "recall", key, vars));
    } else if (on.followup && today >= addDays(r.recall_date, 7) && today <= addDays(r.recall_date, 13)) {
      const key = `recall_followup:patient:${r.patient_id}:${r.recall_date}`;
      if (!sent.has(key)) out.push(patientDue(r, "recall_followup", key, vars));
    }
  }
  return out;
}

// ---------- birthday ----------
export interface BirthdayRow extends PatientContact {
  birthday: string | null;
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** MM-DD of the birthday as celebrated this year (Feb 29 -> Feb 28 in other years). */
export function birthdayThisYear(birthday: string, year: number): string {
  const md = birthday.slice(5, 10);
  return md === "02-29" && !isLeap(year) ? "02-28" : md;
}

export function dueBirthdays(rows: BirthdayRow[], now: Date, sent: Set<string>): Due[] {
  if (!isDaytime(now)) return [];
  const today = manilaDate(now);
  const year = Number(today.slice(0, 4));
  const out: Due[] = [];
  for (const r of rows) {
    if (!r.birthday || !/^\d{4}-\d{2}-\d{2}/.test(r.birthday)) continue;
    if (birthdayThisYear(r.birthday, year) !== today.slice(5, 10) || !canEmailPatient(r)) continue;
    const key = `birthday:patient:${r.patient_id}:${year}`;
    if (sent.has(key)) continue;
    out.push(patientDue(r, "birthday", key, { date: longDate(today) }));
  }
  return out;
}

// ---------- lead follow-up ----------
export interface LeadRow {
  lead_id: number;
  name: string | null;
  email: string | null;
  stage: string;
  created_at: string;
  /** 1 when this address unsubscribed (as a lead, or as a patient with the same email). */
  blocked: number;
}

/** 1 day after the lead came in, still not booked. Caught up until 3 days, never later. */
export function dueLeadFollowups(rows: LeadRow[], now: Date, sent: Set<string>): Due[] {
  if (!isDaytime(now)) return [];
  const t = now.getTime();
  const out: Due[] = [];
  for (const r of rows) {
    if (r.stage !== "new" && r.stage !== "contacted") continue;
    if (!validEmail(r.email) || Number(r.blocked) === 1) continue;
    const age = t - new Date(r.created_at).getTime();
    if (age < 24 * HOUR || age > 72 * HOUR) continue;
    const key = `lead_followup:lead:${r.lead_id}`;
    if (sent.has(key)) continue;
    const first = firstWord(r.name) || "there";
    out.push({
      automation: "lead_followup", dedupeKey: key, to: r.email.trim(), leadId: r.lead_id,
      vars: { first_name: first, patient_name: (r.name ?? "").trim() || first, date: longDate(manilaDate(now)) },
    });
  }
  return out;
}

// ---------- all together ----------
export interface DueInput {
  enabled: Partial<Record<Automation, boolean>>;
  appointments: ApptRow[];
  noShows: NoShowRow[];
  visits: VisitRow[];
  recalls: RecallRow[];
  birthdays: BirthdayRow[];
  leads: LeadRow[];
  /** dedupe keys already in email_log */
  sent: Set<string>;
}

/** Everything due now, most urgent first. Disabled automations give nothing. */
export function collectDue(input: DueInput, now: Date): Due[] {
  const on = (a: Automation) => input.enabled[a] === true;
  const s = input.sent;
  return [
    ...(on("no_show") ? dueNoShows(input.noShows, now, s) : []),
    ...dueAppointmentReminders(input.appointments, now, { reminder24: on("appointment_reminder"), reminder2h: on("appointment_reminder_2h") }, s),
    ...(on("post_treatment") ? duePostTreatment(input.visits, now, s) : []),
    ...dueRecalls(input.recalls, now, { recall: on("recall"), followup: on("recall_followup") }, s),
    ...(on("birthday") ? dueBirthdays(input.birthdays, now, s) : []),
    ...(on("lead_followup") ? dueLeadFollowups(input.leads, now, s) : []),
  ];
}
