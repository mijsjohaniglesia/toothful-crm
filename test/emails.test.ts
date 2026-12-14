import { describe, expect, it } from "vitest";
import {
  birthdayThisYear, canEmailPatient, collectDue, dueAppointmentReminders, dueBirthdays, dueLeadFollowups, dueNoShows,
  duePostTreatment, dueRecalls, isDaytime, type ApptRow, type DueInput, type PatientContact,
} from "../src/worker/lib/emails-due";
import { longDate, manilaTime, render, unknownFields, footer, AUTOMATIONS } from "../src/worker/lib/emails-templates";
import { parseSegment } from "../src/worker/lib/emails-segments";

/** Manila wall clock -> Date. "2026-12-10 09:00" */
const at = (s: string) => new Date(`${s.replace(" ", "T")}:00+08:00`);
const iso = (s: string) => at(s).toISOString();
const none = new Set<string>();

const P: PatientContact = {
  patient_id: 1, first_name: "Ana", last_name: "Cruz", email: "ana@example.com",
  email_consent: 1, email_unsubscribed_at: null, unsubscribe_token: "tok1",
};

describe("consent", () => {
  it("needs consent, no unsubscribe, and a real address", () => {
    expect(canEmailPatient(P)).toBe(true);
    expect(canEmailPatient({ ...P, email_consent: 0 })).toBe(false);
    expect(canEmailPatient({ ...P, email_unsubscribed_at: "2026-12-01T00:00:00Z" })).toBe(false);
    expect(canEmailPatient({ ...P, email: null })).toBe(false);
    expect(canEmailPatient({ ...P, email: "not-an-email" })).toBe(false);
  });
});

describe("daytime window (Manila)", () => {
  it("is 08:00 to 19:59 Manila", () => {
    expect(isDaytime(at("2026-12-10 07:59"))).toBe(false);
    expect(isDaytime(at("2026-12-10 08:00"))).toBe(true);
    expect(isDaytime(at("2026-12-10 19:59"))).toBe(true);
    expect(isDaytime(at("2026-12-10 20:00"))).toBe(false);
  });
});

describe("appointment reminders", () => {
  const appt = (starts: string, extra: Partial<ApptRow> = {}): ApptRow => ({ ...P, appt_id: 42, starts_at: iso(starts), status: "booked", ...extra });
  const both = { reminder24: true, reminder2h: true };

  it("sends the 24 h reminder inside 24 hours, not before", () => {
    expect(dueAppointmentReminders([appt("2026-12-11 10:00")], at("2026-12-10 09:59"), both, none)).toHaveLength(0);
    const d = dueAppointmentReminders([appt("2026-12-11 10:00")], at("2026-12-10 10:00"), both, none);
    expect(d).toHaveLength(1);
    expect(d[0].automation).toBe("appointment_reminder");
    expect(d[0].vars.time).toBe("10:00 AM");
    expect(d[0].vars.date).toBe("Friday, December 11");
  });

  it("switches to the 2 h reminder in the last 2 hours", () => {
    const d = dueAppointmentReminders([appt("2026-12-10 14:00")], at("2026-12-10 12:30"), both, none);
    expect(d.map((x) => x.automation)).toEqual(["appointment_reminder_2h"]);
  });

  it("with the 2 h reminder off, still sends the 24 h one for a late booking", () => {
    const d = dueAppointmentReminders([appt("2026-12-10 14:00")], at("2026-12-10 12:30"), { reminder24: true, reminder2h: false }, none);
    expect(d.map((x) => x.automation)).toEqual(["appointment_reminder"]);
  });

  it("skips past, cancelled, no-consent and already-sent appointments", () => {
    const now = at("2026-12-10 10:00");
    expect(dueAppointmentReminders([appt("2026-12-10 09:00")], now, both, none)).toHaveLength(0);
    expect(dueAppointmentReminders([appt("2026-12-11 09:00", { status: "cancelled" })], now, both, none)).toHaveLength(0);
    expect(dueAppointmentReminders([appt("2026-12-11 09:00", { email_consent: 0 })], now, both, none)).toHaveLength(0);
    const first = dueAppointmentReminders([appt("2026-12-11 09:00")], now, both, none);
    expect(dueAppointmentReminders([appt("2026-12-11 09:00")], now, both, new Set([first[0].dedupeKey]))).toHaveLength(0);
  });

  it("a moved appointment gets a new reminder (key includes the start time)", () => {
    const now = at("2026-12-10 10:00");
    const a = dueAppointmentReminders([appt("2026-12-11 09:00")], now, both, none)[0].dedupeKey;
    const b = dueAppointmentReminders([appt("2026-12-11 09:30")], now, both, none)[0].dedupeKey;
    expect(a).not.toBe(b);
  });
});

describe("no-show", () => {
  const row = { ...P, appt_id: 7, starts_at: iso("2026-12-10 09:00"), status: "no_show", status_changed_at: iso("2026-12-10 10:15") };
  it("sends on the same Manila day only", () => {
    expect(dueNoShows([row], at("2026-12-10 18:00"), none)).toHaveLength(1);
    expect(dueNoShows([row], at("2026-12-11 08:00"), none)).toHaveLength(0);
  });
  it("uses the Manila day, not the UTC day", () => {
    // 07:30 Manila on Dec 11 is still Dec 10 in UTC.
    const early = { ...row, status_changed_at: iso("2026-12-11 07:30") };
    expect(dueNoShows([early], at("2026-12-11 07:40"), none)).toHaveLength(1);
  });
  it("ignores rows that are not no-show", () => {
    expect(dueNoShows([{ ...row, status: "done" }], at("2026-12-10 18:00"), none)).toHaveLength(0);
  });
});

describe("post-treatment check-in", () => {
  it("goes 1 day after the visit, in daytime, caught up on day 2, not later", () => {
    const v = { ...P, visit_date: "2026-12-09" };
    expect(duePostTreatment([v], at("2026-12-10 07:00"), none)).toHaveLength(0);
    expect(duePostTreatment([v], at("2026-12-10 09:00"), none)).toHaveLength(1);
    expect(duePostTreatment([v], at("2026-12-11 09:00"), none)).toHaveLength(1);
    expect(duePostTreatment([v], at("2026-12-12 09:00"), none)).toHaveLength(0);
    expect(duePostTreatment([{ ...P, visit_date: "2026-12-10" }], at("2026-12-10 15:00"), none)).toHaveLength(0);
  });
  it("two visits the same day give one email", () => {
    const v = { ...P, visit_date: "2026-12-09" };
    expect(duePostTreatment([v, v], at("2026-12-10 09:00"), none)).toHaveLength(1);
  });
});

describe("recall", () => {
  const r = (extra = {}) => ({ ...P, recall_date: "2026-12-10", status: "recall_due", has_booking: 0, ...extra });
  const both = { recall: true, followup: true };

  it("sends on the recall date in daytime", () => {
    expect(dueRecalls([r()], at("2026-12-09 12:00"), both, none)).toHaveLength(0);
    expect(dueRecalls([r()], at("2026-12-10 06:00"), both, none)).toHaveLength(0);
    const d = dueRecalls([r()], at("2026-12-10 09:00"), both, none);
    expect(d.map((x) => x.automation)).toEqual(["recall"]);
    expect(d[0].dedupeKey).toBe("recall:patient:1:2026-12-10");
  });

  it("sends the second note 7 days later if not booked", () => {
    const d = dueRecalls([r()], at("2026-12-17 09:00"), both, none);
    expect(d.map((x) => x.automation)).toEqual(["recall_followup"]);
    expect(dueRecalls([r({ has_booking: 1 })], at("2026-12-17 09:00"), both, none)).toHaveLength(0);
    expect(dueRecalls([r()], at("2026-12-24 09:00"), both, none)).toHaveLength(0);
  });

  it("skips booked and inactive patients", () => {
    expect(dueRecalls([r({ has_booking: 1 })], at("2026-12-10 09:00"), both, none)).toHaveLength(0);
    expect(dueRecalls([r({ status: "inactive" })], at("2026-12-10 09:00"), both, none)).toHaveLength(0);
  });

  it("respects each toggle", () => {
    expect(dueRecalls([r()], at("2026-12-10 09:00"), { recall: false, followup: true }, none)).toHaveLength(0);
    expect(dueRecalls([r()], at("2026-12-17 09:00"), { recall: true, followup: false }, none)).toHaveLength(0);
  });
});

describe("birthday", () => {
  it("sends on the Manila birthday, once a year", () => {
    const b = { ...P, birthday: "1990-12-10" };
    const d = dueBirthdays([b], at("2026-12-10 09:00"), none);
    expect(d).toHaveLength(1);
    expect(d[0].dedupeKey).toBe("birthday:patient:1:2026");
    expect(dueBirthdays([b], at("2026-12-10 09:00"), new Set(["birthday:patient:1:2026"]))).toHaveLength(0);
    expect(dueBirthdays([b], at("2026-12-11 09:00"), none)).toHaveLength(0);
  });
  it("Feb 29 birthdays are greeted on Feb 28 in other years", () => {
    expect(birthdayThisYear("2000-02-29", 2027)).toBe("02-28");
    expect(birthdayThisYear("2000-02-29", 2028)).toBe("02-29");
    expect(dueBirthdays([{ ...P, birthday: "2000-02-29" }], at("2027-02-28 10:00"), none)).toHaveLength(1);
  });
});

describe("lead follow-up", () => {
  const lead = (extra = {}) => ({ lead_id: 9, name: "Jose Rizal", email: "jose@example.com", stage: "new", created_at: iso("2026-12-09 10:00"), blocked: 0, ...extra });
  it("sends 1 day after the lead came in, until day 3", () => {
    expect(dueLeadFollowups([lead()], at("2026-12-10 09:59"), none)).toHaveLength(0);
    const d = dueLeadFollowups([lead()], at("2026-12-10 10:00"), none);
    expect(d).toHaveLength(1);
    expect(d[0].vars.first_name).toBe("Jose");
    expect(d[0].leadId).toBe(9);
    expect(dueLeadFollowups([lead()], at("2026-12-12 11:00"), none)).toHaveLength(0);
  });
  it("skips booked, blocked and email-less leads", () => {
    const now = at("2026-12-10 12:00");
    expect(dueLeadFollowups([lead({ stage: "booked" })], now, none)).toHaveLength(0);
    expect(dueLeadFollowups([lead({ blocked: 1 })], now, none)).toHaveLength(0);
    expect(dueLeadFollowups([lead({ email: null })], now, none)).toHaveLength(0);
  });
});

describe("collectDue", () => {
  const input = (enabled: DueInput["enabled"]): DueInput => ({
    enabled,
    appointments: [{ ...P, appt_id: 1, starts_at: iso("2026-12-11 09:00"), status: "booked" }],
    noShows: [{ ...P, appt_id: 2, starts_at: iso("2026-12-10 08:00"), status: "no_show", status_changed_at: iso("2026-12-10 09:00") }],
    visits: [{ ...P, visit_date: "2026-12-09" }],
    recalls: [{ ...P, recall_date: "2026-12-10", status: "recall_due", has_booking: 0 }],
    birthdays: [{ ...P, birthday: "1990-12-10" }],
    leads: [{ lead_id: 3, name: "Lea", email: "lea@example.com", stage: "new", created_at: iso("2026-12-09 09:00"), blocked: 0 }],
    sent: new Set(),
  });
  const now = at("2026-12-10 10:00");

  it("gives nothing when every automation is off", () => {
    expect(collectDue(input({}), now)).toHaveLength(0);
  });

  it("gives every enabled type, no-show first", () => {
    const all = Object.fromEntries(AUTOMATIONS.map((a) => [a, true]));
    const d = collectDue(input(all), now);
    expect(d.map((x) => x.automation)).toEqual(["no_show", "appointment_reminder", "post_treatment", "recall", "birthday", "lead_followup"]);
    expect(new Set(d.map((x) => x.dedupeKey)).size).toBe(d.length);
  });

  it("a second run with the keys logged gives nothing", () => {
    const all = Object.fromEntries(AUTOMATIONS.map((a) => [a, true]));
    const first = collectDue(input(all), now);
    const again = collectDue({ ...input(all), sent: new Set(first.map((x) => x.dedupeKey)) }, now);
    expect(again).toHaveLength(0);
  });
});

describe("templates", () => {
  it("fills merge fields and blanks unknown ones", () => {
    expect(render("Hi {{first_name}}, see you {{ date }} at {{time}}.{{nope}}", { first_name: "Ana", date: "Friday", time: "9:00 AM" }))
      .toBe("Hi Ana, see you Friday at 9:00 AM.");
  });
  it("finds typos in field names", () => {
    expect(unknownFields("Hi {{frist_name}} {{first_name}}")).toEqual(["frist_name"]);
  });
  it("formats Manila time and dates", () => {
    expect(manilaTime("2026-12-10T06:30:00.000Z")).toBe("2:30 PM");
    expect(manilaTime("2026-12-10T16:05:00.000Z")).toBe("12:05 AM");
    expect(longDate("2026-12-12")).toBe("Saturday, December 12");
  });
  it("footer carries the unsubscribe link", () => {
    expect(footer("Smile Clinic", "https://x/api/public/unsubscribe?t=abc")).toContain("https://x/api/public/unsubscribe?t=abc");
  });
});

describe("segments", () => {
  it("parses the allowed segments only", () => {
    expect(parseSegment("all")?.params).toEqual([]);
    expect(parseSegment("recall_due")?.params).toEqual(["recall_due"]);
    expect(parseSegment("status:inactive")?.params).toEqual(["inactive"]);
    expect(parseSegment("birthday_month:3")?.params).toEqual(["03"]);
    expect(parseSegment("birthday_month:13")).toBeNull();
    expect(parseSegment("status:x' OR 1=1")).toBeNull();
    expect(parseSegment("")).toBeNull();
  });
});
