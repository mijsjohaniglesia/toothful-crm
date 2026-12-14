import { Hono } from "hono";
import type { AppEnv, Env } from "../env";
import { randomToken } from "../lib/crypto";
import { badRequest, notFound, num, readJson, str } from "../lib/http";
import { nowIso } from "../lib/time";

/**
 * Leads pipeline. Session E.
 *
 * Contract (see docs/ARCHITECTURE.md):
 * - `routes` is mounted at /api/leads behind requireAuth.
 * - `publicRoutes` is mounted at / with NO auth (webhooks, unsubscribe). Prefix paths yourself.
 * - `cron` runs every 5 minutes from the scheduled handler. Keep it idempotent.
 * - `POST /api/leads/:id/convert` creates a patient (status active) from the lead and sets leads.patient_id.
 */
export const routes = new Hono<AppEnv>();
export const publicRoutes = new Hono<AppEnv>();

export const STAGES = ["new", "contacted", "booked", "showed", "lost"] as const;
export type Stage = (typeof STAGES)[number];

export interface Lead {
  id: number;
  name: string | null;
  mobile: string | null;
  email: string | null;
  messenger_id: string | null;
  concern: string | null;
  stage: Stage;
  patient_id: number | null;
  source: string;
  created_at: string;
  updated_at: string;
}

/** "+63 917-123-4567" → "09171234567". Leaves anything that does not look like a PH mobile as typed. */
export function normalizeMobile(raw: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  const m = digits.match(/^(?:\+?63|0)?(9\d{9})$/);
  return m ? `0${m[1]}` : raw.trim() || null;
}

/** Surname particles common in PH names ("dela Cruz", "de los Santos", "San Juan"). */
const PARTICLES = new Set(["de", "del", "dela", "della", "delos", "de los", "los", "la", "san", "sta", "sta.", "santa", "van", "von"]);

/** Split "Maria Clara Santos" into first "Maria Clara", last "Santos"; "Juan dela Cruz" into "Juan" / "dela Cruz". */
export function splitName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first: parts[0] ?? "", last: "" };
  let i = parts.length - 1;
  while (i > 1 && PARTICLES.has(parts[i - 1].toLowerCase())) i--;
  return { first: parts.slice(0, i).join(" "), last: parts.slice(i).join(" ") };
}

/**
 * Create or update the lead tied to a conversation with fields the bot captured. Only non-empty values
 * overwrite. Returns the lead id, or null when nothing was captured and no lead exists yet.
 */
export async function upsertLeadFromChat(
  env: Env,
  conv: { id: number; messenger_id: string; lead_id: number | null; patient_id: number | null },
  fields: { name: string | null; mobile: string | null; concern: string | null; email?: string | null },
  source: string,
): Promise<number | null> {
  const db = env.DB;
  const mobile = normalizeMobile(fields.mobile);
  const email = fields.email?.trim().toLowerCase() || null;
  let leadId = conv.lead_id;
  if (!leadId) {
    const existing = await db.prepare("SELECT id FROM leads WHERE messenger_id = ? ORDER BY id DESC LIMIT 1")
      .bind(conv.messenger_id).first<{ id: number }>();
    leadId = existing?.id ?? null;
  }
  if (!leadId) {
    if (!fields.name && !mobile && !fields.concern && !email) return null;
    const r = await db.prepare(
      "INSERT INTO leads (name, mobile, email, messenger_id, concern, stage, patient_id, source) VALUES (?, ?, ?, ?, ?, 'new', ?, ?)",
    ).bind(fields.name, mobile, email, conv.messenger_id, fields.concern, conv.patient_id, source).run();
    leadId = Number(r.meta.last_row_id);
  } else if (fields.name || mobile || fields.concern || email) {
    await db.prepare(
      "UPDATE leads SET name = COALESCE(?, name), mobile = COALESCE(?, mobile), email = COALESCE(email, ?), concern = COALESCE(?, concern), updated_at = ? WHERE id = ?",
    ).bind(fields.name, mobile, email, fields.concern, nowIso(), leadId).run();
  }
  if (conv.lead_id !== leadId) {
    await db.prepare("UPDATE conversations SET lead_id = ? WHERE id = ?").bind(leadId, conv.id).run();
  }
  return leadId;
}

const LEAD_COLS = "l.id, l.name, l.mobile, l.email, l.messenger_id, l.concern, l.stage, l.patient_id, l.source, l.created_at, l.updated_at";

// ---------- routes ----------

/** GET /api/leads?stage=&q= → { leads } (newest first) with conversation id and patient name. */
routes.get("/", async (c) => {
  const stage = c.req.query("stage");
  const q = str(c.req.query("q"));
  const where: string[] = [];
  const args: unknown[] = [];
  if (stage) {
    if (!STAGES.includes(stage as Stage)) badRequest("Unknown stage");
    where.push("l.stage = ?"); args.push(stage);
  }
  if (q) {
    where.push("(l.name LIKE ? OR l.mobile LIKE ? OR l.concern LIKE ?)");
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const rows = await c.env.DB.prepare(
    `SELECT ${LEAD_COLS}, cv.id AS conversation_id, cv.needs_reply, p.first_name AS patient_first_name, p.last_name AS patient_last_name
     FROM leads l
     LEFT JOIN conversations cv ON cv.lead_id = l.id
     LEFT JOIN patients p ON p.id = l.patient_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     GROUP BY l.id ORDER BY l.created_at DESC LIMIT 500`,
  ).bind(...args).all();
  return c.json({ leads: rows.results });
});

/** POST /api/leads → add a lead by hand (walk-in, phone call). */
routes.post("/", async (c) => {
  const b = await readJson(c.req);
  const name = str(b.name);
  const mobile = normalizeMobile(str(b.mobile));
  if (!name && !mobile) badRequest("Enter a name or a mobile number.");
  const stage = (str(b.stage) ?? "new") as Stage;
  if (!STAGES.includes(stage)) badRequest("Unknown stage");
  const r = await c.env.DB.prepare(
    "INSERT INTO leads (name, mobile, email, concern, stage, source) VALUES (?, ?, ?, ?, ?, ?)",
  ).bind(name, mobile, str(b.email)?.toLowerCase() ?? null, str(b.concern), stage, str(b.source) ?? "manual").run();
  const lead = await c.env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads l WHERE l.id = ?`).bind(r.meta.last_row_id).first();
  return c.json({ lead });
});

/** GET /api/leads/:id → { lead, conversation, matches } — matches = existing patients with the same mobile or name. */
routes.get("/:id", async (c) => {
  const id = num(c.req.param("id"));
  const lead = await c.env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads l WHERE l.id = ?`).bind(id).first<Lead>();
  if (!lead) notFound("Lead not found");
  const conversation = await c.env.DB.prepare(
    "SELECT id, needs_reply, bot_paused, last_message_at FROM conversations WHERE lead_id = ? ORDER BY id DESC LIMIT 1",
  ).bind(id).first();
  const patient = lead.patient_id
    ? await c.env.DB.prepare("SELECT id, first_name, last_name, mobile FROM patients WHERE id = ?").bind(lead.patient_id).first()
    : null;
  let matches: unknown[] = [];
  if (!lead.patient_id && (lead.mobile || lead.name)) {
    const { first, last } = splitName(lead.name ?? "");
    const r = await c.env.DB.prepare(
      `SELECT id, first_name, last_name, mobile FROM patients
       WHERE (? IS NOT NULL AND mobile = ?) OR (? != '' AND ? != '' AND lower(first_name) = lower(?) AND lower(last_name) = lower(?))
       LIMIT 5`,
    ).bind(lead.mobile, lead.mobile, first, last, first, last).all();
    matches = r.results;
  }
  return c.json({ lead, conversation, patient, matches });
});

/** PATCH /api/leads/:id → edit fields and/or stage. */
routes.patch("/:id", async (c) => {
  const id = num(c.req.param("id"));
  const b = await readJson(c.req);
  const sets: string[] = [];
  const args: unknown[] = [];
  for (const k of ["name", "concern"] as const) if (k in b) { sets.push(`${k} = ?`); args.push(str(b[k])); }
  if ("mobile" in b) { sets.push("mobile = ?"); args.push(normalizeMobile(str(b.mobile))); }
  if ("email" in b) {
    const e = str(b.email)?.toLowerCase() ?? null;
    if (e && !e.includes("@")) badRequest("Enter a valid email.");
    sets.push("email = ?"); args.push(e);
  }
  if ("stage" in b) {
    if (!STAGES.includes(b.stage as Stage)) badRequest("Unknown stage");
    sets.push("stage = ?"); args.push(b.stage);
  }
  if (!sets.length) badRequest("Nothing to update");
  sets.push("updated_at = ?"); args.push(nowIso());
  const r = await c.env.DB.prepare(`UPDATE leads SET ${sets.join(", ")} WHERE id = ?`).bind(...args, id).run();
  if (!r.meta.changes) notFound("Lead not found");
  const lead = await c.env.DB.prepare(`SELECT ${LEAD_COLS} FROM leads l WHERE l.id = ?`).bind(id).first();
  return c.json({ lead });
});

routes.delete("/:id", async (c) => {
  const id = num(c.req.param("id"));
  await c.env.DB.prepare("DELETE FROM leads WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

/**
 * POST /api/leads/:id/convert → { patient_id }.
 * Body { patient_id } links the lead to an existing patient instead of creating one.
 */
routes.post("/:id/convert", async (c) => {
  const id = num(c.req.param("id"));
  const b = await readJson(c.req);
  const db = c.env.DB;
  const lead = await db.prepare(`SELECT ${LEAD_COLS} FROM leads l WHERE l.id = ?`).bind(id).first<Lead>();
  if (!lead) notFound("Lead not found");
  if (lead.patient_id) badRequest("This lead is already a patient.");

  let patientId = num(b.patient_id);
  if (patientId) {
    const p = await db.prepare("SELECT id FROM patients WHERE id = ?").bind(patientId).first();
    if (!p) notFound("Patient not found");
  } else {
    if (!lead.name) badRequest("Add the lead's name first.");
    const { first, last } = splitName(lead.name);
    const now = nowIso();
    const r = await db.prepare(
      `INSERT INTO patients (first_name, last_name, mobile, email, source, status, unsubscribe_token, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    ).bind(
      first, last, lead.mobile, lead.email,
      lead.source === "messenger" ? "Facebook Messenger" : lead.source,
      randomToken(16), lead.concern ? `First concern: ${lead.concern}` : null, now, now,
    ).run();
    patientId = Number(r.meta.last_row_id);
  }
  await db.batch([
    db.prepare("UPDATE leads SET patient_id = ?, updated_at = ? WHERE id = ?").bind(patientId, nowIso(), id),
    db.prepare("UPDATE conversations SET patient_id = ? WHERE lead_id = ?").bind(patientId, id),
  ]);
  return c.json({ patient_id: patientId });
});

export async function cron(_env: Env, _now: Date): Promise<void> {}
