import { Hono } from "hono";
import type { AppEnv, Env } from "../env";
import { badRequest, notFound, num, readJson, str } from "../lib/http";
import { manilaDate, manilaToday, nowIso } from "../lib/time";
import { CONDITIONS, SURFACES, dateField, isDate, isTooth } from "../lib/patients-util";

/**
 * Odontogram + visits: tooth_records (append-only), visits. Session A.
 * Mounted at /api/odontogram behind requireAuth.
 *
 *   GET  /patients/:pid/chart?visit=<id>|date=<YYYY-MM-DD>  current chart, or chart as of a past visit/date
 *   GET  /patients/:pid/history                              every tooth record (newest first)
 *   POST /patients/:pid/records                              append chart changes (no visit)
 *   GET  /patients/:pid/visits                               visit list
 *   POST /patients/:pid/visits                               new visit + chart changes, updates recall
 *   GET  /patients/:pid/visit-draft?appointment=<id>         pre-fill for a visit from an appointment
 *   GET  /visits/:vid                                        one visit + its tooth records
 *   PUT  /visits/:vid                                        edit visit details (chart history stays as-is)
 */
export const routes = new Hono<AppEnv>();
export const publicRoutes = new Hono<AppEnv>();

interface ToothChange { tooth: number; surface: string | null; condition: string; note: string | null }
interface Procedure { tooth: number | null; surfaces: string | null; procedure: string; note: string | null }

interface VisitRow {
  id: number; patient_id: number; appointment_id: number | null; visit_date: string; procedures: string | null;
  notes: string | null; fee: number | null; next_recall_date: string | null; created_at: string;
}

function intParam(v: string | undefined, what: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) notFound(`${what} not found`);
  return n;
}

async function requirePatient(env: Env, id: number): Promise<void> {
  const p = await env.DB.prepare("SELECT id FROM patients WHERE id = ?").bind(id).first();
  if (!p) notFound("Patient not found");
}

function cleanChanges(raw: unknown): ToothChange[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) badRequest("Chart changes must be a list.");
  if (raw.length > 500) badRequest("Too many chart changes at once.");
  return raw.map((r: Record<string, unknown>) => {
    const tooth = Number(r.tooth);
    if (!isTooth(tooth)) badRequest(`Tooth ${String(r.tooth)} is not a valid FDI number.`);
    const surface = str(r.surface);
    if (surface && !(SURFACES as readonly string[]).includes(surface)) badRequest(`Surface ${surface} is not M, O, D, B or L.`);
    const condition = str(r.condition);
    if (!condition || !(CONDITIONS as readonly string[]).includes(condition)) badRequest(`Unknown condition: ${String(r.condition)}.`);
    return { tooth, surface, condition, note: str(r.note) };
  });
}

function cleanProcedures(raw: unknown): Procedure[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) badRequest("Procedures must be a list.");
  return raw
    .map((r: Record<string, unknown>) => {
      const procedure = str(r.procedure);
      const toothN = num(r.tooth);
      if (toothN !== null && !isTooth(toothN)) badRequest(`Tooth ${toothN} is not a valid FDI number.`);
      return { tooth: toothN, surfaces: str(r.surfaces), procedure: procedure ?? "", note: str(r.note) };
    })
    .filter((p) => p.procedure || p.note);
}

/**
 * A whole-tooth "healthy" clears the tooth: we also append "healthy" for each surface that still has a
 * condition, so the latest-row rule gives a clean tooth. History is never overwritten.
 */
async function expandClears(env: Env, patientId: number, changes: ToothChange[]): Promise<ToothChange[]> {
  const clears = changes.filter((c) => c.surface === null && c.condition === "healthy");
  if (!clears.length) return changes;
  const current = await chartAsOf(env, patientId, null);
  const out = [...changes];
  for (const cl of clears) {
    for (const r of current) {
      if (r.tooth === cl.tooth && r.surface && r.condition !== "healthy" &&
        !changes.some((c) => c.tooth === r.tooth && c.surface === r.surface)) {
        out.push({ tooth: r.tooth, surface: r.surface, condition: "healthy", note: cl.note });
      }
    }
  }
  return out;
}

interface ChartRow { id: number; tooth: number; surface: string | null; condition: string; note: string | null; recorded_date: string; visit_id: number | null }

/**
 * Chart = latest record per (tooth, surface), ordered by recorded date then id.
 * As of a visit: records dated before the visit, plus records up to and including that visit's own rows on that date.
 */
async function chartAsOf(env: Env, patientId: number, asOf: { date: string; maxId?: number } | null): Promise<ChartRow[]> {
  let filter = "";
  const args: unknown[] = [patientId];
  if (asOf) {
    if (asOf.maxId !== undefined) {
      filter = "AND (recorded_date < ? OR (recorded_date = ? AND id <= ?))";
      args.push(asOf.date, asOf.date, asOf.maxId);
    } else {
      filter = "AND recorded_date <= ?";
      args.push(asOf.date);
    }
  }
  const res = await env.DB.prepare(
    `SELECT id, tooth, surface, condition, note, recorded_date, visit_id FROM (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY tooth, IFNULL(surface, '') ORDER BY recorded_date DESC, id DESC) AS rn
       FROM tooth_records WHERE patient_id = ? ${filter}
     ) WHERE rn = 1 AND condition != 'healthy' ORDER BY tooth, surface`,
  ).bind(...args).all<ChartRow>();
  return res.results;
}

function parseVisit(v: VisitRow) {
  let procedures: Procedure[] = [];
  try { procedures = v.procedures ? (JSON.parse(v.procedures) as Procedure[]) : []; } catch { procedures = []; }
  return { ...v, procedures };
}

function toothInsert(env: Env, patientId: number, visitId: number | null, date: string, c: ToothChange): D1PreparedStatement {
  return env.DB.prepare(
    "INSERT INTO tooth_records (patient_id, visit_id, tooth, surface, condition, note, recorded_date) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(patientId, visitId, c.tooth, c.surface, c.condition, c.note, date);
}

// ---------------------------------------------------------------- chart

routes.get("/patients/:pid/chart", async (c) => {
  const pid = intParam(c.req.param("pid"), "Patient");
  await requirePatient(c.env, pid);
  const visitQ = c.req.query("visit");
  const dateQ = c.req.query("date");
  let asOf: { date: string; maxId?: number } | null = null;
  let visit: ReturnType<typeof parseVisit> | null = null;
  if (visitQ) {
    const v = await c.env.DB.prepare("SELECT * FROM visits WHERE id = ? AND patient_id = ?").bind(Number(visitQ), pid).first<VisitRow>();
    if (!v) notFound("Visit not found");
    visit = parseVisit(v);
    // Same-day records count only up to this visit's own last record (or those made before the visit).
    const maxRow = await c.env.DB.prepare(
      "SELECT MAX(id) AS m FROM tooth_records WHERE patient_id = ? AND (visit_id = ? OR created_at <= ?)",
    ).bind(pid, v.id, v.created_at).first<{ m: number | null }>();
    asOf = { date: v.visit_date, maxId: maxRow?.m ?? 0 };
  } else if (dateQ) {
    if (!isDate(dateQ)) badRequest("Date must be YYYY-MM-DD.");
    asOf = { date: dateQ };
  }
  const records = await chartAsOf(c.env, pid, asOf);
  return c.json({ records, as_of: asOf?.date ?? null, visit });
});

routes.get("/patients/:pid/history", async (c) => {
  const pid = intParam(c.req.param("pid"), "Patient");
  await requirePatient(c.env, pid);
  const res = await c.env.DB.prepare(
    `SELECT t.id, t.tooth, t.surface, t.condition, t.note, t.recorded_date, t.visit_id, t.created_at, v.visit_date
     FROM tooth_records t LEFT JOIN visits v ON v.id = t.visit_id
     WHERE t.patient_id = ? ORDER BY t.recorded_date DESC, t.id DESC LIMIT 2000`,
  ).bind(pid).all();
  return c.json({ records: res.results });
});

routes.post("/patients/:pid/records", async (c) => {
  const pid = intParam(c.req.param("pid"), "Patient");
  await requirePatient(c.env, pid);
  const b = await readJson(c.req);
  const date = dateField(b.date, "Date") ?? manilaToday();
  const visitId = num(b.visit_id);
  if (visitId) {
    const v = await c.env.DB.prepare("SELECT id FROM visits WHERE id = ? AND patient_id = ?").bind(visitId, pid).first();
    if (!v) badRequest("That visit is not for this patient.");
  }
  const changes = await expandClears(c.env, pid, cleanChanges(b.changes));
  if (!changes.length) badRequest("No chart changes to save.");
  await c.env.DB.batch(changes.map((ch) => toothInsert(c.env, pid, visitId, date, ch)));
  return c.json({ saved: changes.length, records: await chartAsOf(c.env, pid, null) });
});

// ---------------------------------------------------------------- visits

routes.get("/patients/:pid/visits", async (c) => {
  const pid = intParam(c.req.param("pid"), "Patient");
  await requirePatient(c.env, pid);
  const res = await c.env.DB.prepare(
    `SELECT v.*, (SELECT COUNT(*) FROM tooth_records t WHERE t.visit_id = v.id) AS chart_changes,
            (SELECT COUNT(*) FROM attachments a WHERE a.visit_id = v.id) AS files
     FROM visits v WHERE v.patient_id = ? ORDER BY v.visit_date DESC, v.id DESC`,
  ).bind(pid).all<VisitRow & { chart_changes: number; files: number }>();
  return c.json({ visits: res.results.map((v) => ({ ...parseVisit(v), chart_changes: v.chart_changes, files: v.files })) });
});

routes.get("/patients/:pid/visit-draft", async (c) => {
  const pid = intParam(c.req.param("pid"), "Patient");
  await requirePatient(c.env, pid);
  const apptId = Number(c.req.query("appointment"));
  if (!apptId) return c.json({ draft: { visit_date: manilaToday(), procedure: null, appointment_id: null }, existing_visit_id: null });
  const a = await c.env.DB.prepare("SELECT id, patient_id, starts_at, procedure, notes FROM appointments WHERE id = ?")
    .bind(apptId).first<{ id: number; patient_id: number; starts_at: string; procedure: string | null; notes: string | null }>();
  if (!a || a.patient_id !== pid) notFound("Appointment not found for this patient");
  const existing = await c.env.DB.prepare("SELECT id FROM visits WHERE appointment_id = ?").bind(apptId).first<{ id: number }>();
  return c.json({
    draft: { visit_date: manilaDate(a.starts_at), procedure: a.procedure, notes: a.notes, appointment_id: a.id },
    existing_visit_id: existing?.id ?? null,
  });
});

routes.post("/patients/:pid/visits", async (c) => {
  const pid = intParam(c.req.param("pid"), "Patient");
  await requirePatient(c.env, pid);
  const b = await readJson(c.req);
  const visitDate = dateField(b.visit_date, "Visit date");
  if (!visitDate) badRequest("Enter the visit date.");
  if (visitDate > manilaToday()) badRequest("Visit date cannot be in the future.");
  const recall = dateField(b.next_recall_date, "Next recall date");
  const fee = num(b.fee);
  if (fee !== null && fee < 0) badRequest("Fee cannot be negative.");
  const apptId = num(b.appointment_id);
  if (apptId) {
    const a = await c.env.DB.prepare("SELECT patient_id FROM appointments WHERE id = ?").bind(apptId).first<{ patient_id: number }>();
    if (!a || a.patient_id !== pid) badRequest("That appointment is not for this patient.");
    const dup = await c.env.DB.prepare("SELECT id FROM visits WHERE appointment_id = ?").bind(apptId).first();
    if (dup) badRequest("A visit is already saved for this appointment.");
  }
  const procedures = cleanProcedures(b.procedures);
  const changes = await expandClears(c.env, pid, cleanChanges(b.changes));

  const visit = await c.env.DB.prepare(
    `INSERT INTO visits (patient_id, appointment_id, visit_date, procedures, notes, fee, next_recall_date)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(pid, apptId, visitDate, JSON.stringify(procedures), str(b.notes), fee, recall).first<VisitRow>();

  const stmts = changes.map((ch) => toothInsert(c.env, pid, visit!.id, visitDate, ch));
  // Contract: visit save copies the recall date to the patient and makes them active.
  stmts.push(
    recall
      ? c.env.DB.prepare("UPDATE patients SET recall_date = ?, status = 'active', updated_at = ? WHERE id = ?").bind(recall, nowIso(), pid)
      : c.env.DB.prepare("UPDATE patients SET status = 'active', updated_at = ? WHERE id = ?").bind(nowIso(), pid),
  );
  await c.env.DB.batch(stmts);
  return c.json({ visit: parseVisit(visit!), chart_changes: changes.length });
});

routes.get("/visits/:vid", async (c) => {
  const vid = intParam(c.req.param("vid"), "Visit");
  const v = await c.env.DB.prepare("SELECT * FROM visits WHERE id = ?").bind(vid).first<VisitRow>();
  if (!v) notFound("Visit not found");
  const [teeth, files] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT id, tooth, surface, condition, note, recorded_date FROM tooth_records WHERE visit_id = ? ORDER BY id").bind(vid),
    c.env.DB.prepare("SELECT * FROM attachments WHERE visit_id = ? ORDER BY id").bind(vid),
  ]);
  return c.json({ visit: parseVisit(v), records: teeth.results, attachments: files.results });
});

routes.put("/visits/:vid", async (c) => {
  const vid = intParam(c.req.param("vid"), "Visit");
  const v = await c.env.DB.prepare("SELECT * FROM visits WHERE id = ?").bind(vid).first<VisitRow>();
  if (!v) notFound("Visit not found");
  const b = await readJson(c.req);
  const fee = "fee" in b ? num(b.fee) : v.fee;
  if (fee !== null && fee < 0) badRequest("Fee cannot be negative.");
  const recall = "next_recall_date" in b ? dateField(b.next_recall_date, "Next recall date") : v.next_recall_date;
  const procedures = "procedures" in b ? JSON.stringify(cleanProcedures(b.procedures)) : v.procedures;
  const notes = "notes" in b ? str(b.notes) : v.notes;
  const row = await c.env.DB.prepare(
    "UPDATE visits SET procedures = ?, notes = ?, fee = ?, next_recall_date = ? WHERE id = ? RETURNING *",
  ).bind(procedures, notes, fee, recall, vid).first<VisitRow>();
  // If this is the patient's latest visit and the recall date changed, keep the patient in step.
  if (recall !== v.next_recall_date && recall) {
    const latest = await c.env.DB.prepare("SELECT id FROM visits WHERE patient_id = ? ORDER BY visit_date DESC, id DESC LIMIT 1")
      .bind(v.patient_id).first<{ id: number }>();
    if (latest?.id === vid) {
      await c.env.DB.prepare(
        "UPDATE patients SET recall_date = ?, status = CASE WHEN status = 'recall_due' THEN 'active' ELSE status END, updated_at = ? WHERE id = ?",
      ).bind(recall, nowIso(), v.patient_id).run();
    }
  }
  return c.json({ visit: parseVisit(row!) });
});

export async function cron(_env: Env, _now: Date): Promise<void> {}
