import { Hono } from "hono";
import type { AppEnv, Env } from "../env";
import { badRequest, notFound, num, readJson, str } from "../lib/http";
import { getSetting, type ClinicHours, type DayHours } from "../lib/settings";
import { MANILA_OFFSET_MIN, manilaDate, nowIso } from "../lib/time";

/**
 * Calendar + appointments. Session B.
 *
 * Routes (mounted at /api/appointments, behind login):
 * - GET    /?from=<iso>&to=<iso>   list, with patient first_name, last_name, mobile (contract B)
 * - GET    /config                  clinic hours + default length, for the calendar grid
 * - POST   /check                   { patient_id?, starts_at, duration_min, id? } → { warnings: string[] }
 * - POST   /                        create
 * - GET    /:id                     one appointment with patient fields
 * - PUT    /:id                     partial update (patient, time, length, procedure, notes, status)
 * - POST   /:id/status              { status } shortcut used by the status buttons
 * - DELETE /:id                     remove a booking made by mistake
 *
 * Lead stage rules: booking a patient moves their lead from new/contacted to booked;
 * marking done moves it to showed. No-show only sets the status; session D's cron sends the email.
 */
export const routes = new Hono<AppEnv>();
export const publicRoutes = new Hono<AppEnv>();

export const STATUSES = ["booked", "confirmed", "done", "no_show", "cancelled"] as const;
export type AppointmentStatus = (typeof STATUSES)[number];

export interface Appointment {
  id: number;
  patient_id: number;
  starts_at: string;
  duration_min: number;
  procedure: string | null;
  notes: string | null;
  status: AppointmentStatus;
  status_changed_at: string | null;
  created_at: string;
}

const SELECT_WITH_PATIENT =
  "SELECT a.*, p.first_name, p.last_name, p.mobile, p.email FROM appointments a JOIN patients p ON p.id = a.patient_id";

// ---------- helpers ----------

function isoOrBad(v: unknown, label: string): string {
  const s = str(v);
  if (!s) badRequest(`${label} is required`);
  const t = Date.parse(s);
  if (Number.isNaN(t)) badRequest(`${label} is not a valid date and time`);
  return new Date(t).toISOString();
}

function durationOrBad(v: unknown): number {
  const n = num(v);
  if (n === null || !Number.isInteger(n) || n < 5 || n > 480) badRequest("Length must be 5 to 480 minutes");
  return n;
}

function statusOrBad(v: unknown): AppointmentStatus {
  if (typeof v !== "string" || !(STATUSES as readonly string[]).includes(v)) badRequest("Unknown status");
  return v as AppointmentStatus;
}

async function patientExists(env: Env, id: number): Promise<void> {
  const row = await env.DB.prepare("SELECT id FROM patients WHERE id = ?").bind(id).first();
  if (!row) badRequest("Patient not found");
}

async function getOne(env: Env, id: number) {
  const row = await env.DB.prepare(`${SELECT_WITH_PATIENT} WHERE a.id = ?`).bind(id).first();
  if (!row) notFound("Appointment not found");
  return row as unknown as Appointment & { first_name: string; last_name: string; mobile: string | null; email: string | null };
}

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** Minutes since Manila midnight for an ISO instant. */
function manilaMinutes(iso: string): number {
  const d = new Date(Date.parse(iso) + MANILA_OFFSET_MIN * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function hhmmToMin(s: string): number {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
}

function dayHours(hours: ClinicHours, date: string): DayHours {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return hours[DAY_KEYS[dow]];
}

/** Warnings shown before saving. The dentist may save anyway. */
async function warningsFor(env: Env, startsAt: string, duration: number, excludeId: number | null): Promise<string[]> {
  const out: string[] = [];
  const hours = await getSetting(env, "hours");
  const date = manilaDate(startsAt);
  const day = dayHours(hours, date);
  const start = manilaMinutes(startsAt);
  const end = start + duration;
  if (!day || day.closed) {
    out.push("The clinic is closed on this day.");
  } else {
    if (start < hhmmToMin(day.open) || end > hhmmToMin(day.close)) {
      out.push(`This is outside clinic hours (${day.open} to ${day.close}).`);
    }
    if (hours.lunch && start < hhmmToMin(hours.lunch.end) && end > hhmmToMin(hours.lunch.start)) {
      out.push(`This is during the lunch break (${hours.lunch.start} to ${hours.lunch.end}).`);
    }
  }
  if (end > 24 * 60) out.push("This runs past midnight.");

  const endIso = new Date(Date.parse(startsAt) + duration * 60_000).toISOString();
  // Overlap: other live appointment that starts before our end and ends after our start.
  // Look back 8 hours for long appointments that started earlier.
  const lookBack = new Date(Date.parse(startsAt) - 8 * 3600_000).toISOString();
  const rows = await env.DB.prepare(
    `${SELECT_WITH_PATIENT} WHERE a.starts_at >= ? AND a.starts_at < ? AND a.status NOT IN ('cancelled','no_show') AND a.id != ?`,
  ).bind(lookBack, endIso, excludeId ?? -1).all<Appointment & { first_name: string; last_name: string }>();
  for (const r of rows.results) {
    const rEnd = Date.parse(r.starts_at) + r.duration_min * 60_000;
    if (rEnd > Date.parse(startsAt)) {
      const t = new Date(Date.parse(r.starts_at) + MANILA_OFFSET_MIN * 60_000).toISOString().slice(11, 16);
      out.push(`Overlaps with ${r.first_name} ${r.last_name} at ${t}.`);
    }
  }
  return out;
}

/** Lead stage rules from docs/ARCHITECTURE.md. */
async function bumpLead(env: Env, patientId: number, to: "booked" | "showed"): Promise<void> {
  const from = to === "booked" ? "('new','contacted')" : "('new','contacted','booked')";
  await env.DB.prepare(
    `UPDATE leads SET stage = ?, updated_at = ? WHERE patient_id = ? AND stage IN ${from}`,
  ).bind(to, nowIso(), patientId).run();
}

// ---------- routes ----------

routes.get("/", async (c) => {
  const from = isoOrBad(c.req.query("from"), "from");
  const to = isoOrBad(c.req.query("to"), "to");
  if (to <= from) badRequest("to must be after from");
  const rows = await c.env.DB.prepare(
    "SELECT a.*, p.first_name, p.last_name, p.mobile FROM appointments a JOIN patients p ON p.id = a.patient_id " +
      "WHERE a.starts_at >= ? AND a.starts_at < ? ORDER BY a.starts_at, a.id",
  ).bind(from, to).all();
  return c.json({ appointments: rows.results });
});

routes.get("/config", async (c) => {
  const [hours, defaultMin] = await Promise.all([
    getSetting(c.env, "hours"),
    getSetting(c.env, "appointment_default_min"),
  ]);
  return c.json({ hours, appointment_default_min: defaultMin });
});

routes.post("/check", async (c) => {
  const b = await readJson(c.req);
  const startsAt = isoOrBad(b.starts_at, "Date and time");
  const duration = durationOrBad(b.duration_min);
  const id = num(b.id);
  return c.json({ warnings: await warningsFor(c.env, startsAt, duration, id) });
});

routes.post("/", async (c) => {
  const b = await readJson(c.req);
  const patientId = num(b.patient_id);
  if (!patientId) badRequest("Pick a patient");
  await patientExists(c.env, patientId);
  const startsAt = isoOrBad(b.starts_at, "Date and time");
  const duration = b.duration_min === undefined
    ? await getSetting(c.env, "appointment_default_min")
    : durationOrBad(b.duration_min);
  const status = b.status === undefined ? "booked" : statusOrBad(b.status);
  const res = await c.env.DB.prepare(
    "INSERT INTO appointments (patient_id, starts_at, duration_min, procedure, notes, status, status_changed_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
  ).bind(patientId, startsAt, duration, str(b.procedure), str(b.notes), status, nowIso()).first<{ id: number }>();
  if (status !== "cancelled") await bumpLead(c.env, patientId, status === "done" ? "showed" : "booked");
  return c.json({ appointment: await getOne(c.env, res!.id) });
});

routes.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) notFound("Appointment not found");
  return c.json({ appointment: await getOne(c.env, id) });
});

routes.put("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const cur = await getOne(c.env, id);
  const b = await readJson(c.req);
  const sets: string[] = [];
  const vals: unknown[] = [];
  let patientId = cur.patient_id;
  if ("patient_id" in b) {
    const p = num(b.patient_id);
    if (!p) badRequest("Pick a patient");
    await patientExists(c.env, p);
    patientId = p;
    sets.push("patient_id = ?"); vals.push(p);
  }
  if ("starts_at" in b) { sets.push("starts_at = ?"); vals.push(isoOrBad(b.starts_at, "Date and time")); }
  if ("duration_min" in b) { sets.push("duration_min = ?"); vals.push(durationOrBad(b.duration_min)); }
  if ("procedure" in b) { sets.push("procedure = ?"); vals.push(str(b.procedure)); }
  if ("notes" in b) { sets.push("notes = ?"); vals.push(str(b.notes)); }
  let newStatus: AppointmentStatus | null = null;
  if ("status" in b) {
    newStatus = statusOrBad(b.status);
    if (newStatus !== cur.status) {
      sets.push("status = ?", "status_changed_at = ?"); vals.push(newStatus, nowIso());
    } else newStatus = null;
  }
  if (sets.length) {
    await c.env.DB.prepare(`UPDATE appointments SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
  }
  if (newStatus === "done") await bumpLead(c.env, patientId, "showed");
  else if (patientId !== cur.patient_id && (newStatus ?? cur.status) !== "cancelled") await bumpLead(c.env, patientId, "booked");
  return c.json({ appointment: await getOne(c.env, id) });
});

routes.post("/:id/status", async (c) => {
  const id = Number(c.req.param("id"));
  const cur = await getOne(c.env, id);
  const b = await readJson(c.req);
  const status = statusOrBad(b.status);
  if (status !== cur.status) {
    await c.env.DB.prepare("UPDATE appointments SET status = ?, status_changed_at = ? WHERE id = ?")
      .bind(status, nowIso(), id).run();
    if (status === "done") await bumpLead(c.env, cur.patient_id, "showed");
  }
  return c.json({ appointment: await getOne(c.env, id) });
});

routes.delete("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  await getOne(c.env, id);
  await c.env.DB.prepare("DELETE FROM appointments WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

export async function cron(_env: Env, _now: Date): Promise<void> {}
