import { Hono } from "hono";
import type { AppEnv, Env } from "../env";
import { badRequest, notFound, num, readJson, str } from "../lib/http";
import { randomToken } from "../lib/crypto";
import { manilaToday, nowIso } from "../lib/time";
import {
  PATIENT_STATUSES, SEXES, csvRows, dateField, dupKey, isEmail, normalizeMobile, parseBool, parseLooseDate, parseSex,
} from "../lib/patients-util";

/**
 * Patients: profile, medical history, attachments (R2), CSV import, export and delete. Session A.
 * Mounted at /api/patients behind requireAuth. See docs/ARCHITECTURE.md.
 */
export const routes = new Hono<AppEnv>();
export const publicRoutes = new Hono<AppEnv>();

export interface PatientRow {
  id: number;
  first_name: string;
  last_name: string;
  birthday: string | null;
  sex: string | null;
  mobile: string | null;
  email: string | null;
  address: string | null;
  emergency_contact_name: string | null;
  emergency_contact_mobile: string | null;
  source: string | null;
  status: string;
  recall_date: string | null;
  privacy_consent: number;
  privacy_consent_date: string | null;
  email_consent: number;
  email_unsubscribed_at: string | null;
  unsubscribe_token: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** No SVG or HTML: those could run scripts when opened. */
const ALLOWED_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif", "image/bmp", "image/tiff",
  "application/pdf", "application/dicom",
]);
/** Types the browser can show inline; anything else downloads. */
const INLINE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "image/bmp", "application/pdf"]);
const LIST_COLS =
  "id, first_name, last_name, birthday, sex, mobile, email, status, recall_date, privacy_consent, email_consent, created_at, updated_at";

function pid(v: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) notFound("Patient not found");
  return n;
}

export async function loadPatient(env: Env, id: number): Promise<PatientRow> {
  const p = await env.DB.prepare("SELECT * FROM patients WHERE id = ?").bind(id).first<PatientRow>();
  if (!p) notFound("Patient not found");
  return p;
}

/** Public shape: never leak the unsubscribe token in list views; profile keeps it out too. */
function publicPatient(p: PatientRow): Omit<PatientRow, "unsubscribe_token"> {
  const { unsubscribe_token: _t, ...rest } = p;
  return rest;
}

type PatientInput = Partial<Omit<PatientRow, "id" | "created_at" | "updated_at" | "unsubscribe_token" | "email_unsubscribed_at">>;

/** Validate and clean patient fields from a request body. `partial` = only fields present are returned. */
function cleanPatient(body: Record<string, unknown>, partial: boolean): PatientInput {
  const out: PatientInput = {};
  const has = (k: string) => !partial || k in body;
  if (has("first_name")) {
    const v = str(body.first_name);
    if (!v) badRequest("Enter the first name.");
    out.first_name = v;
  }
  if (has("last_name")) {
    const v = str(body.last_name);
    if (!v) badRequest("Enter the last name.");
    out.last_name = v;
  }
  if (has("birthday")) out.birthday = dateField(body.birthday, "Birthday");
  if (has("sex")) {
    const v = str(body.sex);
    if (v && !(SEXES as readonly string[]).includes(v)) badRequest("Sex must be M, F or Other.");
    out.sex = v;
  }
  if (has("mobile")) out.mobile = str(body.mobile);
  if (has("email")) {
    const v = str(body.email);
    if (v && !isEmail(v)) badRequest("Email looks wrong.");
    out.email = v ? v.toLowerCase() : null;
  }
  for (const k of ["address", "emergency_contact_name", "emergency_contact_mobile", "source", "notes"] as const) {
    if (has(k)) out[k] = str(body[k]);
  }
  if (has("status")) {
    const v = str(body.status) ?? "active";
    if (!(PATIENT_STATUSES as readonly string[]).includes(v)) badRequest("Unknown status.");
    out.status = v;
  }
  if (has("recall_date")) out.recall_date = dateField(body.recall_date, "Recall date");
  if (has("privacy_consent")) out.privacy_consent = parseBool(body.privacy_consent) ? 1 : 0;
  if (has("privacy_consent_date")) out.privacy_consent_date = dateField(body.privacy_consent_date, "Consent date");
  if (has("email_consent")) out.email_consent = parseBool(body.email_consent) ? 1 : 0;
  return out;
}

async function insertPatient(env: Env, p: PatientInput): Promise<PatientRow> {
  const privacy = p.privacy_consent ?? 0;
  const row = await env.DB.prepare(
    `INSERT INTO patients (first_name, last_name, birthday, sex, mobile, email, address, emergency_contact_name,
       emergency_contact_mobile, source, status, recall_date, privacy_consent, privacy_consent_date, email_consent,
       unsubscribe_token, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(
    p.first_name, p.last_name, p.birthday ?? null, p.sex ?? null, p.mobile ?? null, p.email ?? null, p.address ?? null,
    p.emergency_contact_name ?? null, p.emergency_contact_mobile ?? null, p.source ?? null, p.status ?? "active",
    p.recall_date ?? null, privacy, privacy ? (p.privacy_consent_date ?? manilaToday()) : null, p.email_consent ?? 0,
    randomToken(18), p.notes ?? null,
  ).first<PatientRow>();
  return row!;
}

// ---------------------------------------------------------------- list + create

routes.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  const status = (c.req.query("status") ?? "").trim();
  const limit = Math.min(Math.max(Number(c.req.query("limit")) || 50, 1), 500);
  const offset = Math.max(Number(c.req.query("offset")) || 0, 0);
  const where: string[] = [];
  const args: unknown[] = [];
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    const digits = q.replace(/\D/g, "");
    const parts = [
      "lower(first_name) LIKE ?", "lower(last_name) LIKE ?", "lower(first_name || ' ' || last_name) LIKE ?",
      "lower(last_name || ', ' || first_name) LIKE ?", "mobile LIKE ?",
    ];
    args.push(like, like, like, like, `%${q}%`);
    if (digits.length >= 3) {
      // Match mobile ignoring spaces/dashes, and +63 vs 0 prefix.
      const tail = normalizeMobile(digits).replace(/^0/, "");
      parts.push("replace(replace(replace(replace(mobile, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?");
      args.push(`%${tail}%`);
    }
    where.push(`(${parts.join(" OR ")})`);
  }
  if (status) {
    if (!(PATIENT_STATUSES as readonly string[]).includes(status)) badRequest("Unknown status.");
    if (status === "recall_due") {
      // Include active patients whose date passed but the cron hasn't flipped yet.
      where.push("(status = 'recall_due' OR (status = 'active' AND recall_date IS NOT NULL AND recall_date <= ?))");
      args.push(manilaToday());
    } else {
      where.push("status = ?");
      args.push(status);
    }
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const order = status === "recall_due" ? "ORDER BY recall_date ASC, last_name, first_name" : "ORDER BY lower(last_name), lower(first_name), id";
  const [rows, total] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT ${LIST_COLS} FROM patients ${w} ${order} LIMIT ? OFFSET ?`).bind(...args, limit, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM patients ${w}`).bind(...args),
  ]);
  return c.json({ patients: rows.results, total: (total.results[0] as { n: number }).n });
});

routes.post("/", async (c) => {
  const body = await readJson(c.req);
  const p = cleanPatient(body, false);
  const patient = await insertPatient(c.env, p);
  return c.json({ patient: publicPatient(patient) });
});

// ---------------------------------------------------------------- CSV import

interface ImportRow {
  first_name?: string; last_name?: string; full_name?: string; birthday?: string; sex?: string; mobile?: string;
  email?: string; address?: string; emergency_contact_name?: string; emergency_contact_mobile?: string; source?: string;
  recall_date?: string; notes?: string; privacy_consent?: string; email_consent?: string;
  allergies?: string; conditions?: string; medications?: string; alerts?: string;
}

interface CheckedRow {
  index: number;
  patient: PatientInput | null;
  medical: { allergies: string | null; conditions: string | null; medications: string | null; alerts: string | null } | null;
  errors: string[];
  warnings: string[];
  duplicate: null | { kind: "existing"; patient_id: number; name: string } | { kind: "file"; row: number };
}

function splitFull(full: string): [string, string] {
  const s = full.trim().replace(/\s+/g, " ");
  if (s.includes(",")) {
    const [last, first] = s.split(",", 2).map((x) => x.trim());
    return [first ?? "", last ?? ""];
  }
  const i = s.lastIndexOf(" ");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
}

async function checkRows(env: Env, rows: ImportRow[]): Promise<CheckedRow[]> {
  const existing = await env.DB.prepare("SELECT id, first_name, last_name, mobile FROM patients")
    .all<{ id: number; first_name: string; last_name: string; mobile: string | null }>();
  const byKey = new Map<string, { id: number; name: string }>();
  for (const e of existing.results) byKey.set(dupKey(e.first_name, e.last_name, e.mobile), { id: e.id, name: `${e.first_name} ${e.last_name}` });
  const seen = new Map<string, number>();
  const s = (v: unknown) => (typeof v === "string" ? v.trim() || null : v == null ? null : String(v).trim() || null);

  return rows.map((r, index) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    let first = s(r.first_name);
    let last = s(r.last_name);
    if ((!first || !last) && s(r.full_name)) {
      const [f, l] = splitFull(s(r.full_name)!);
      first = first ?? (f || null);
      last = last ?? (l || null);
    }
    if (!first) errors.push("No first name");
    if (!last) errors.push("No last name");
    const bdayRaw = s(r.birthday);
    const birthday = parseLooseDate(bdayRaw);
    if (bdayRaw && !birthday) warnings.push(`Birthday "${bdayRaw}" not understood, left blank`);
    const recallRaw = s(r.recall_date);
    const recall = parseLooseDate(recallRaw);
    if (recallRaw && !recall) warnings.push(`Recall date "${recallRaw}" not understood, left blank`);
    let email = s(r.email);
    if (email && !isEmail(email)) { warnings.push(`Email "${email}" looks wrong, left blank`); email = null; }
    const patient: PatientInput | null = errors.length ? null : {
      first_name: first!, last_name: last!, birthday, sex: parseSex(s(r.sex)), mobile: s(r.mobile),
      email: email?.toLowerCase() ?? null, address: s(r.address), emergency_contact_name: s(r.emergency_contact_name),
      emergency_contact_mobile: s(r.emergency_contact_mobile), source: s(r.source) ?? "CSV import", status: "active",
      recall_date: recall, notes: s(r.notes), privacy_consent: parseBool(r.privacy_consent) ? 1 : 0,
      email_consent: parseBool(r.email_consent) ? 1 : 0,
    };
    const med = { allergies: s(r.allergies), conditions: s(r.conditions), medications: s(r.medications), alerts: s(r.alerts) };
    const hasMed = Object.values(med).some(Boolean);
    let duplicate: CheckedRow["duplicate"] = null;
    if (patient) {
      const key = dupKey(first, last, r.mobile);
      const ex = byKey.get(key);
      if (ex) duplicate = { kind: "existing", patient_id: ex.id, name: ex.name };
      else if (seen.has(key)) duplicate = { kind: "file", row: seen.get(key)! + 1 };
      else seen.set(key, index);
    }
    return { index, patient, medical: hasMed ? med : null, errors, warnings, duplicate };
  });
}

function readRows(body: Record<string, unknown>): ImportRow[] {
  const rows = body.rows;
  if (!Array.isArray(rows)) badRequest("No rows to import.");
  if (rows.length === 0) badRequest("The file has no rows.");
  if (rows.length > 5000) badRequest("Too many rows. Split the file into parts of 5,000 or less.");
  return rows as ImportRow[];
}

/** Dry run: validation + duplicate flags (name + mobile, against the database and inside the file). */
routes.post("/import/check", async (c) => {
  const rows = readRows(await readJson(c.req));
  const checked = await checkRows(c.env, rows);
  return c.json({
    rows: checked.map(({ index, patient, errors, warnings, duplicate }) => ({ index, patient, errors, warnings, duplicate })),
    summary: {
      total: checked.length,
      ok: checked.filter((r) => r.patient && !r.duplicate).length,
      duplicates: checked.filter((r) => r.duplicate).length,
      errors: checked.filter((r) => !r.patient).length,
    },
  });
});

/** Import. Duplicates are skipped unless `include_duplicates` lists their row indexes. */
routes.post("/import", async (c) => {
  const body = await readJson(c.req);
  const rows = readRows(body);
  const include = new Set(Array.isArray(body.include_duplicates) ? (body.include_duplicates as number[]) : []);
  const checked = await checkRows(c.env, rows);
  const toInsert = checked.filter((r) => r.patient && (!r.duplicate || include.has(r.index)));

  // Keep the original file in R2 for the record.
  const raw = typeof body.raw === "string" ? body.raw : null;
  if (raw && raw.length < 10 * 1024 * 1024) {
    const name = (str(body.file_name) ?? "import.csv").replace(/[^\w.-]+/g, "_").slice(0, 80);
    await c.env.FILES.put(`imports/${new Date().toISOString().replace(/[:.]/g, "-")}-${name}`, raw, {
      httpMetadata: { contentType: "text/csv" },
    });
  }

  let imported = 0;
  const CHUNK = 40;
  for (let i = 0; i < toInsert.length; i += CHUNK) {
    const part = toInsert.slice(i, i + CHUNK);
    const today = manilaToday();
    const stmts = part.map(({ patient: p }) =>
      c.env.DB.prepare(
        `INSERT INTO patients (first_name, last_name, birthday, sex, mobile, email, address, emergency_contact_name,
           emergency_contact_mobile, source, status, recall_date, privacy_consent, privacy_consent_date, email_consent,
           unsubscribe_token, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?) RETURNING id`,
      ).bind(
        p!.first_name, p!.last_name, p!.birthday ?? null, p!.sex ?? null, p!.mobile ?? null, p!.email ?? null,
        p!.address ?? null, p!.emergency_contact_name ?? null, p!.emergency_contact_mobile ?? null, p!.source ?? null,
        p!.recall_date ?? null, p!.privacy_consent ?? 0, p!.privacy_consent ? today : null, p!.email_consent ?? 0,
        randomToken(18), p!.notes ?? null,
      ),
    );
    const res = await c.env.DB.batch<{ id: number }>(stmts);
    const medStmts: D1PreparedStatement[] = [];
    res.forEach((r, j) => {
      const id = r.results[0]?.id;
      const med = part[j].medical;
      if (id && med) {
        medStmts.push(c.env.DB.prepare(
          "INSERT INTO medical_history (patient_id, allergies, conditions, medications, alerts) VALUES (?, ?, ?, ?, ?)",
        ).bind(id, med.allergies, med.conditions, med.medications, med.alerts));
      }
    });
    if (medStmts.length) await c.env.DB.batch(medStmts);
    imported += part.length;
  }
  return c.json({
    imported,
    skipped_duplicates: checked.filter((r) => r.patient && r.duplicate && !include.has(r.index)).length,
    skipped_errors: checked.filter((r) => !r.patient).length,
  });
});

// ---------------------------------------------------------------- attachments (file routes before /:id)

routes.get("/attachments/:aid/file", async (c) => {
  const a = await c.env.DB.prepare("SELECT * FROM attachments WHERE id = ?").bind(Number(c.req.param("aid")))
    .first<{ r2_key: string; file_name: string; file_type: string | null }>();
  if (!a) notFound("File not found");
  const obj = await c.env.FILES.get(a.r2_key);
  if (!obj) notFound("File is missing from storage");
  const download = c.req.query("download") === "1" || !INLINE_TYPES.has(a.file_type ?? "");
  const safeName = a.file_name.replace(/["\\\r\n]/g, "_");
  return new Response(obj.body, {
    headers: {
      "Content-Type": a.file_type || "application/octet-stream",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safeName}"`,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

routes.patch("/attachments/:aid", async (c) => {
  const body = await readJson(c.req);
  const aid = Number(c.req.param("aid"));
  const sets: string[] = [];
  const args: unknown[] = [];
  if ("caption" in body) { sets.push("caption = ?"); args.push(str(body.caption)); }
  if ("visit_id" in body) {
    const vid = num(body.visit_id);
    if (vid) {
      const ok = await c.env.DB.prepare("SELECT v.id FROM visits v JOIN attachments a ON a.patient_id = v.patient_id WHERE v.id = ? AND a.id = ?")
        .bind(vid, aid).first();
      if (!ok) badRequest("That visit is not for this patient.");
    }
    sets.push("visit_id = ?"); args.push(vid);
  }
  if (!sets.length) badRequest("Nothing to change.");
  const row = await c.env.DB.prepare(`UPDATE attachments SET ${sets.join(", ")} WHERE id = ? RETURNING *`).bind(...args, aid).first();
  if (!row) notFound("File not found");
  return c.json({ attachment: row });
});

routes.delete("/attachments/:aid", async (c) => {
  const a = await c.env.DB.prepare("DELETE FROM attachments WHERE id = ? RETURNING r2_key").bind(Number(c.req.param("aid")))
    .first<{ r2_key: string }>();
  if (!a) notFound("File not found");
  await c.env.FILES.delete(a.r2_key);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- one patient

routes.get("/:id", async (c) => {
  const id = pid(c.req.param("id"));
  const patient = await loadPatient(c.env, id);
  const mh = await c.env.DB.prepare("SELECT * FROM medical_history WHERE patient_id = ?").bind(id).first();
  return c.json({
    patient: publicPatient(patient),
    medical_history: mh ?? { patient_id: id, allergies: null, conditions: null, medications: null, blood_pressure_note: null, alerts: null, updated_at: null },
  });
});

routes.put("/:id", async (c) => {
  const id = pid(c.req.param("id"));
  const before = await loadPatient(c.env, id);
  const body = await readJson(c.req);
  const p = cleanPatient(body, true);
  // Consent ticked now with no date given: today. Unticked: clear the date.
  if (p.privacy_consent === 1 && !p.privacy_consent_date && !before.privacy_consent_date) p.privacy_consent_date = manilaToday();
  if (p.privacy_consent === 0) p.privacy_consent_date = null;
  const entries = Object.entries(p);
  // `resubscribe: true` = patient asked in person for emails again after an unsubscribe.
  const extra = body.resubscribe === true && before.email_unsubscribed_at ? ", email_unsubscribed_at = NULL" : "";
  if (!entries.length && !extra) badRequest("Nothing to change.");
  const sets = entries.map(([k]) => `${k} = ?`).join(", ");
  const row = await c.env.DB.prepare(
    `UPDATE patients SET ${sets}${sets ? "," : ""} updated_at = ?${extra} WHERE id = ? RETURNING *`,
  ).bind(...entries.map(([, v]) => v), nowIso(), id).first<PatientRow>();
  return c.json({ patient: publicPatient(row!) });
});

routes.put("/:id/medical", async (c) => {
  const id = pid(c.req.param("id"));
  await loadPatient(c.env, id);
  const b = await readJson(c.req);
  const row = await c.env.DB.prepare(
    `INSERT INTO medical_history (patient_id, allergies, conditions, medications, blood_pressure_note, alerts, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(patient_id) DO UPDATE SET allergies = excluded.allergies, conditions = excluded.conditions,
       medications = excluded.medications, blood_pressure_note = excluded.blood_pressure_note, alerts = excluded.alerts,
       updated_at = excluded.updated_at
     RETURNING *`,
  ).bind(id, str(b.allergies), str(b.conditions), str(b.medications), str(b.blood_pressure_note), str(b.alerts), nowIso()).first();
  return c.json({ medical_history: row });
});

routes.get("/:id/attachments", async (c) => {
  const id = pid(c.req.param("id"));
  const rows = await c.env.DB.prepare(
    `SELECT a.*, v.visit_date FROM attachments a LEFT JOIN visits v ON v.id = a.visit_id
     WHERE a.patient_id = ? ORDER BY a.id DESC`,
  ).bind(id).all();
  return c.json({ attachments: rows.results });
});

routes.post("/:id/attachments", async (c) => {
  const id = pid(c.req.param("id"));
  await loadPatient(c.env, id);
  const form = await c.req.formData().catch(() => badRequest("Upload must be a form with a file."));
  const file = form.get("file");
  if (!file || typeof file === "string") badRequest("Choose a file to upload.");
  if (file.size === 0) badRequest("The file is empty.");
  if (file.size > MAX_FILE_BYTES) badRequest("File is too big. The limit is 20 MB.");
  const type = file.type || "application/octet-stream";
  if (!ALLOWED_TYPES.has(type)) badRequest("Only photos, x-ray images (JPG, PNG, WebP, HEIC, TIFF, DICOM) and PDF files can be uploaded.");
  const vidRaw = form.get("visit_id");
  const visitId = typeof vidRaw === "string" && vidRaw ? Number(vidRaw) : null;
  if (visitId) {
    const v = await c.env.DB.prepare("SELECT id FROM visits WHERE id = ? AND patient_id = ?").bind(visitId, id).first();
    if (!v) badRequest("That visit is not for this patient.");
  }
  const caption = form.get("caption");
  const safe = (file.name || "file").replace(/[^\w.-]+/g, "_").slice(-80);
  const key = `patients/${id}/${randomToken(9)}-${safe}`;
  await c.env.FILES.put(key, file.stream(), { httpMetadata: { contentType: type } });
  const row = await c.env.DB.prepare(
    `INSERT INTO attachments (patient_id, visit_id, r2_key, file_name, file_type, size_bytes, caption)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(id, visitId, key, file.name || "file", type, file.size, typeof caption === "string" ? str(caption) : null).first();
  return c.json({ attachment: row });
});

/** Data Privacy Act: everything stored about one patient, as one CSV file with sections. */
routes.get("/:id/export", async (c) => {
  const id = pid(c.req.param("id"));
  const p = await loadPatient(c.env, id);
  const db = c.env.DB;
  const [mh, visits, teeth, files, appts, emails, leads] = await db.batch([
    db.prepare("SELECT allergies, conditions, medications, blood_pressure_note, alerts, updated_at FROM medical_history WHERE patient_id = ?").bind(id),
    db.prepare("SELECT id, visit_date, procedures, notes, fee, next_recall_date, created_at FROM visits WHERE patient_id = ? ORDER BY visit_date, id").bind(id),
    db.prepare("SELECT recorded_date, tooth, surface, condition, note, visit_id, created_at FROM tooth_records WHERE patient_id = ? ORDER BY recorded_date, id").bind(id),
    db.prepare("SELECT file_name, file_type, size_bytes, caption, visit_id, created_at FROM attachments WHERE patient_id = ? ORDER BY id").bind(id),
    db.prepare("SELECT starts_at, duration_min, procedure, status, notes FROM appointments WHERE patient_id = ? ORDER BY starts_at").bind(id),
    db.prepare("SELECT automation, to_email, subject, status, sent_at FROM email_log WHERE patient_id = ? ORDER BY id").bind(id),
    db.prepare("SELECT name, mobile, email, concern, stage, source, created_at FROM leads WHERE patient_id = ? ORDER BY id").bind(id),
  ]);
  const section = (title: string, res: D1Result) => {
    const rows = res.results as Record<string, unknown>[];
    if (!rows.length) return [[title], ["(none)"], []];
    const cols = Object.keys(rows[0]);
    return [[title], cols, ...rows.map((r) => cols.map((k) => r[k])), []];
  };
  // Procedures are stored as JSON; show them as "16 O Filling; 38 Extraction".
  for (const v of visits.results as { procedures: string | null }[]) {
    try {
      const list = JSON.parse(v.procedures ?? "[]") as { tooth: number | null; surfaces: string | null; procedure: string; note: string | null }[];
      v.procedures = list.map((x) => [x.tooth, x.surfaces, x.procedure, x.note && `(${x.note})`].filter(Boolean).join(" ")).join("; ");
    } catch { /* keep raw */ }
  }
  const { unsubscribe_token: _t, ...profile } = p;
  const out = [
    ["Toothful patient record export", `Exported ${nowIso()}`],
    [],
    ["PROFILE"],
    ...Object.entries(profile).map(([k, v]) => [k, v]),
    [],
    ...section("MEDICAL HISTORY", mh),
    ...section("VISITS", visits),
    ...section("TOOTH CHART HISTORY", teeth),
    ...section("FILES (stored in the clinic's R2 bucket)", files),
    ...section("APPOINTMENTS", appts),
    ...section("EMAILS SENT", emails),
    ...section("LEADS", leads),
  ];
  const name = `${p.last_name}-${p.first_name}-${id}`.replace(/[^\w-]+/g, "_");
  return new Response("﻿" + csvRows(out), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="patient-${name}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});

/** Data Privacy Act: delete the patient, their records and their files. Body must confirm the name. */
routes.delete("/:id", async (c) => {
  const id = pid(c.req.param("id"));
  const p = await loadPatient(c.env, id);
  const confirm = (c.req.query("confirm") ?? "").trim().toLowerCase();
  if (confirm !== `${p.first_name} ${p.last_name}`.toLowerCase()) badRequest("Type the patient's full name to confirm.");
  const db = c.env.DB;
  const files = await db.prepare("SELECT r2_key FROM attachments WHERE patient_id = ?").bind(id).all<{ r2_key: string }>();
  const keys = files.results.map((f) => f.r2_key);
  for (let i = 0; i < keys.length; i += 500) await c.env.FILES.delete(keys.slice(i, i + 500));
  // Explicit deletes so this works even where foreign keys are not enforced.
  await db.batch([
    db.prepare("DELETE FROM tooth_records WHERE patient_id = ?").bind(id),
    db.prepare("DELETE FROM attachments WHERE patient_id = ?").bind(id),
    db.prepare("DELETE FROM visits WHERE patient_id = ?").bind(id),
    db.prepare("DELETE FROM medical_history WHERE patient_id = ?").bind(id),
    db.prepare("DELETE FROM appointments WHERE patient_id = ?").bind(id),
    db.prepare("UPDATE email_log SET patient_id = NULL, to_email = '(deleted)', subject = '(deleted)' WHERE patient_id = ?").bind(id),
    // Chats and leads linked to this patient hold their name, mobile and messages: erase them too.
    db.prepare(
      "DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE patient_id = ? " +
        "OR lead_id IN (SELECT id FROM leads WHERE patient_id = ?))",
    ).bind(id, id),
    db.prepare("DELETE FROM conversations WHERE patient_id = ? OR lead_id IN (SELECT id FROM leads WHERE patient_id = ?)").bind(id, id),
    db.prepare("UPDATE email_log SET lead_id = NULL, to_email = '(deleted)', subject = '(deleted)' WHERE lead_id IN (SELECT id FROM leads WHERE patient_id = ?)").bind(id),
    db.prepare("DELETE FROM leads WHERE patient_id = ?").bind(id),
    db.prepare("DELETE FROM patients WHERE id = ?").bind(id),
  ]);
  return c.json({ ok: true, files_deleted: keys.length });
});

// ---------------------------------------------------------------- cron

/** Recall: active patients whose recall date has come become recall_due. Idempotent. */
export async function cron(env: Env, now: Date): Promise<void> {
  await env.DB.prepare(
    "UPDATE patients SET status = 'recall_due', updated_at = ? WHERE status = 'active' AND recall_date IS NOT NULL AND recall_date <= ?",
  ).bind(now.toISOString(), manilaToday(now)).run();
}
