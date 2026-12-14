/**
 * Email automations: names, default templates (short Grade 3 English), merge fields and rendering.
 * Pure code, no Worker bindings, so unit tests can import it. Owned by session D.
 */

export const AUTOMATIONS = [
  "appointment_reminder",
  "appointment_reminder_2h",
  "recall",
  "recall_followup",
  "post_treatment",
  "no_show",
  "lead_followup",
  "birthday",
  "promo",
] as const;
export type Automation = (typeof AUTOMATIONS)[number];

export function isAutomation(v: unknown): v is Automation {
  return typeof v === "string" && (AUTOMATIONS as readonly string[]).includes(v);
}

export interface TemplateDefault {
  label: string;
  /** When it is sent, in plain words for the UI. */
  when: string;
  subject: string;
  body: string;
}

export const TEMPLATE_DEFAULTS: Record<Automation, TemplateDefault> = {
  appointment_reminder: {
    label: "Appointment reminder",
    when: "24 hours before the appointment.",
    subject: "Reminder: your dental visit on {{date}}",
    body:
      "Hi {{first_name}},\n\nThis is a reminder of your dental visit.\n\nDate: {{date}}\nTime: {{time}}\n\n" +
      "Please come 10 minutes early. Need to change the time? Call or text us at {{clinic_phone}}.\n\nSee you soon!\n{{clinic_name}}",
  },
  appointment_reminder_2h: {
    label: "Second reminder (2 hours)",
    when: "2 hours before the appointment. Optional.",
    subject: "See you at {{time}} today",
    body:
      "Hi {{first_name}},\n\nYour visit at {{clinic_name}} is today at {{time}}.\n\nWe are ready for you. See you soon!\n\n" +
      "Need help? Call {{clinic_phone}}.",
  },
  recall: {
    label: "Recall reminder",
    when: "On the patient's recall date.",
    subject: "Time for your dental check-up",
    body:
      "Hi {{first_name}},\n\nIt is time for your next check-up at {{clinic_name}}.\n\nA check-up keeps your teeth strong and clean.\n\n" +
      "Call or text us at {{clinic_phone}} to pick a day that works for you.\n\nThank you!\n{{clinic_name}}",
  },
  recall_followup: {
    label: "Recall, second note",
    when: "7 days after the recall date, if the patient has not booked.",
    subject: "Did you book your check-up?",
    body:
      "Hi {{first_name}},\n\nWe sent you a note last week. Your check-up is due.\n\nIt only takes a short time. " +
      "Call or text {{clinic_phone}} to pick a day.\n\nWe hope to see you soon!\n{{clinic_name}}",
  },
  post_treatment: {
    label: "After-visit check-in",
    when: "1 day after a visit.",
    subject: "How are you feeling, {{first_name}}?",
    body:
      "Hi {{first_name}},\n\nThank you for your visit.\n\nHow do you feel? A little soreness is normal for a day or two.\n\n" +
      "If the pain does not go away, call us at {{clinic_phone}}.\n\nTake care!\n{{clinic_name}}",
  },
  no_show: {
    label: "Missed visit",
    when: "The same day an appointment is marked no-show.",
    subject: "We missed you today",
    body:
      "Hi {{first_name}},\n\nWe missed you at your visit today, {{date}}.\n\nThat is okay. Let's find a new time.\n\n" +
      "Call or text us at {{clinic_phone}} to book again.\n\nThank you!\n{{clinic_name}}",
  },
  lead_followup: {
    label: "New inquiry follow-up",
    when: "1 day after a new inquiry that has not booked.",
    subject: "Thank you for messaging {{clinic_name}}",
    body:
      "Hi {{first_name}},\n\nThank you for reaching out to us.\n\nDo you want to book a visit? Call or text {{clinic_phone}} " +
      "and we will find a time for you.\n\nWe are at {{clinic_address}}.\n\nHope to see you soon!\n{{clinic_name}}",
  },
  birthday: {
    label: "Birthday greeting",
    when: "On the patient's birthday.",
    subject: "Happy birthday, {{first_name}}!",
    body:
      "Hi {{first_name}},\n\nHappy birthday from all of us at {{clinic_name}}!\n\nWe hope you have a happy day and a big smile.\n\n" +
      "Take care!\n{{clinic_name}}",
  },
  promo: {
    label: "Promo or newsletter",
    when: "Sent by hand to a group of patients.",
    subject: "News from {{clinic_name}}",
    body:
      "Hi {{first_name}},\n\nWe have news for you.\n\n(Write your news here.)\n\nCall or text {{clinic_phone}} to book.\n\n" +
      "Thank you!\n{{clinic_name}}",
  },
};

export const MERGE_FIELDS = [
  "patient_name", "first_name", "date", "time", "clinic_name", "clinic_phone", "clinic_address",
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export type MergeVars = Partial<Record<MergeField, string>>;

const FIELD_RE = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;

/** Fill {{fields}}. Unknown or empty fields become "". */
export function render(text: string, vars: MergeVars): string {
  return text.replace(FIELD_RE, (_, k: string) => (vars as Record<string, string | undefined>)[k] ?? "");
}

/** Field names used in the text that are not merge fields, e.g. a typo like {{frist_name}}. */
export function unknownFields(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(FIELD_RE)) if (!(MERGE_FIELDS as readonly string[]).includes(m[1])) out.add(m[1]);
  return [...out];
}

/** Plain footer added under every patient or lead email. */
export function footer(clinicName: string, unsubscribeUrl: string): string {
  const who = clinicName ? `from ${clinicName}` : "from us";
  return `\n\n--\nDon't want emails ${who}? Unsubscribe here:\n${unsubscribeUrl}`;
}

// ---------- date and time words (Manila) ----------
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-12" -> "Saturday, December 12" */
export function longDate(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return `${DAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** ISO UTC -> Manila "2:30 PM" */
export function manilaTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 8 * 3600_000);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function firstWord(name: string | null | undefined): string {
  return (name ?? "").trim().split(/\s+/)[0] ?? "";
}
