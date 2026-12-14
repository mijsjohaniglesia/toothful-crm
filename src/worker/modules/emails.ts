import { Hono } from "hono";
import type { AppEnv, Ctx, Env } from "../env";
import { deliver, isMock, resolveSender, type Sender, type SendResult } from "../adapters/resend";
import { badRequest, notFound, num, readJson, str } from "../lib/http";
import { getSetting, getSettings } from "../lib/settings";
import { randomToken } from "../lib/crypto";
import { addDays, manilaDate } from "../lib/time";
import {
  AUTOMATIONS, MERGE_FIELDS, TEMPLATE_DEFAULTS, footer, isAutomation, longDate, render, unknownFields,
  type Automation, type MergeVars,
} from "../lib/emails-templates";
import {
  collectDue, isDaytime, type ApptRow, type BirthdayRow, type Due, type LeadRow, type NoShowRow,
  type RecallRow, type VisitRow,
} from "../lib/emails-due";
import { EMAILABLE_SQL, parseSegment } from "../lib/emails-segments";

/**
 * Email automations, templates, log, unsubscribe, cron sender. Session D.
 *
 * Contract (see docs/ARCHITECTURE.md):
 * - `routes` is mounted at /api/emails behind requireAuth.
 * - `publicRoutes` is mounted at / with NO auth. Only /api/public/unsubscribe lives here.
 * - `cron` runs every 5 minutes. Idempotent: every automated email claims a unique email_log.dedupe_key
 *   before it is sent, so a second run (or two overlapping runs) never sends twice.
 */
export const routes = new Hono<AppEnv>();
export const publicRoutes = new Hono<AppEnv>();

/**
 * Most emails sent in one cron run. Keeps one run inside the Workers free plan limits
 * (50 D1 queries and 50 outgoing requests per invocation, shared with the other modules' cron).
 * Anything left over goes out on the next run, 5 minutes later.
 */
export const MAX_SENDS_PER_RUN = 12;

const UNSUB_PATH = "/api/public/unsubscribe";
const ISO_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

// ---------------------------------------------------------------- sendLogged (exported contract)

export type LogStatus = "sent" | "mocked" | "failed" | "skipped";

export interface LoggedEmail {
  automation: string;
  to: string;
  subject: string;
  text: string;
  patientId?: number | null;
  leadId?: number | null;
  /** When set, the email is sent at most once for this key. A repeat returns 'skipped' without sending. */
  dedupeKey?: string | null;
  headers?: Record<string, string>;
}

/** Send one email and write it to email_log. Returns the logged status. */
export async function sendLogged(env: Env, email: LoggedEmail): Promise<LogStatus> {
  return (await sendAndLog(env, email)).status;
}

async function sendAndLog(env: Env, email: LoggedEmail, sender?: Sender): Promise<{ status: LogStatus; error?: string }> {
  const s = sender ?? (await resolveSender(env));
  const msg = { to: email.to, subject: email.subject, text: email.text, headers: email.headers };
  if (email.dedupeKey) {
    // Claim first, send second: a crash between the two leaves a 'sending' row, never a double email.
    const claim = await env.DB.prepare(
      "INSERT OR IGNORE INTO email_log (patient_id, lead_id, automation, dedupe_key, to_email, subject, status) " +
        "VALUES (?, ?, ?, ?, ?, ?, 'sending')",
    ).bind(email.patientId ?? null, email.leadId ?? null, email.automation, email.dedupeKey, email.to, email.subject).run();
    if (!claim.meta.changes) return { status: "skipped" };
    const r = await deliver(s, msg);
    await env.DB.prepare(`UPDATE email_log SET status = ?, error = ?, provider_id = ?, sent_at = ${ISO_NOW} WHERE dedupe_key = ?`)
      .bind(r.status, r.error ?? null, r.providerId ?? null, email.dedupeKey).run();
    return { status: r.status, error: r.error };
  }
  const r = await deliver(s, msg);
  await logRow(env, email, r);
  return { status: r.status, error: r.error };
}

async function logRow(env: Env, email: LoggedEmail, r: SendResult): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO email_log (patient_id, lead_id, automation, to_email, subject, status, error, provider_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(email.patientId ?? null, email.leadId ?? null, email.automation, email.to, email.subject, r.status, r.error ?? null, r.providerId ?? null).run();
}

// ---------------------------------------------------------------- templates

interface TemplateRow { automation: Automation; subject: string; body: string; enabled: number; updated_at: string }

/** All patient/lead templates. Seeds any missing ones with the defaults (all switched off). */
async function loadTemplates(env: Env): Promise<Map<Automation, TemplateRow>> {
  const read = async () => {
    const rows = await env.DB.prepare("SELECT automation, subject, body, enabled, updated_at FROM email_templates").all<TemplateRow>();
    return new Map(rows.results.filter((r) => isAutomation(r.automation)).map((r) => [r.automation, r]));
  };
  let map = await read();
  const missing = AUTOMATIONS.filter((a) => !map.has(a));
  if (missing.length) {
    await env.DB.batch(missing.map((a) =>
      env.DB.prepare("INSERT OR IGNORE INTO email_templates (automation, subject, body, enabled) VALUES (?, ?, ?, 0)")
        .bind(a, TEMPLATE_DEFAULTS[a].subject, TEMPLATE_DEFAULTS[a].body)));
    map = await read();
  }
  return map;
}

function checkText(subject: string | null, body: string | null): { subject: string; body: string } {
  if (!subject) badRequest("Write a subject.");
  if (!body) badRequest("Write the email text.");
  if (subject.length > 200) badRequest("The subject is too long. Keep it under 200 letters.");
  if (body.length > 10_000) badRequest("The email is too long.");
  const bad = unknownFields(`${subject}\n${body}`);
  if (bad.length) badRequest(`Unknown field {{${bad[0]}}}. You can use: ${MERGE_FIELDS.map((f) => `{{${f}}}`).join(", ")}.`);
  return { subject, body };
}

// ---------------------------------------------------------------- links

async function getBaseUrl(env: Env): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value FROM email_state WHERE key = 'base_url'").first<{ value: string }>();
  return row?.value ?? null;
}

/** The cron has no request URL, so remember the app's origin whenever the dentist uses the Emails pages. */
async function saveBaseUrl(c: Ctx): Promise<void> {
  const origin = new URL(c.req.url).origin;
  await c.env.DB.prepare(
    `INSERT INTO email_state (key, value) VALUES ('base_url', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = ${ISO_NOW} WHERE value <> excluded.value`,
  ).bind(origin).run();
}

function unsubUrl(base: string, token: string): string {
  return `${base}${UNSUB_PATH}?t=${encodeURIComponent(token)}`;
}

function unsubHeaders(url: string): Record<string, string> {
  return { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

/** Token for a lead's address (leads have no token column). One row per lower-case email. */
async function leadToken(env: Env, email: string): Promise<string> {
  const e = email.trim().toLowerCase();
  await env.DB.prepare("INSERT OR IGNORE INTO email_suppressions (email, token) VALUES (?, ?)").bind(e, randomToken(18)).run();
  const row = await env.DB.prepare("SELECT token FROM email_suppressions WHERE email = ?").bind(e).first<{ token: string }>();
  return row!.token;
}

function clinicVars(s: { clinic_name: string; clinic_phone: string; clinic_address: string }): MergeVars {
  return { clinic_name: s.clinic_name, clinic_phone: s.clinic_phone, clinic_address: s.clinic_address };
}

// ---------------------------------------------------------------- cron

const P = "p.id AS patient_id, p.first_name, p.last_name, p.email, p.email_consent, p.email_unsubscribed_at, p.unsubscribe_token";

/** Candidate rows with wide SQL filters; lib/emails-due.ts makes the exact call. */
async function loadCandidates(env: Env, now: Date, on: (a: Automation) => boolean) {
  const db = env.DB;
  const iso = (ms: number) => new Date(now.getTime() + ms).toISOString();
  const today = manilaDate(now);
  const H = 3600_000;
  const none = Promise.resolve({ results: [] as never[] });

  const appointments = on("appointment_reminder") || on("appointment_reminder_2h")
    ? db.prepare(`SELECT a.id AS appt_id, a.starts_at, a.status, ${P} FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.status IN ('booked','confirmed') AND a.starts_at > ? AND a.starts_at <= ? AND p.email IS NOT NULL`)
      .bind(iso(-60_000), iso(24 * H + 60_000)).all<ApptRow>()
    : none;
  const noShows = on("no_show")
    ? db.prepare(`SELECT a.id AS appt_id, a.starts_at, a.status, a.status_changed_at, ${P} FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.status = 'no_show' AND COALESCE(a.status_changed_at, a.starts_at) >= ? AND p.email IS NOT NULL`)
      .bind(iso(-26 * H)).all<NoShowRow>()
    : none;
  const visits = on("post_treatment")
    ? db.prepare(`SELECT v.visit_date, ${P} FROM visits v JOIN patients p ON p.id = v.patient_id
        WHERE v.visit_date IN (?, ?) AND p.email IS NOT NULL`)
      .bind(addDays(today, -1), addDays(today, -2)).all<VisitRow>()
    : none;
  const recalls = on("recall") || on("recall_followup")
    ? db.prepare(`SELECT p.recall_date, p.status, ${P},
          CASE WHEN EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND (
            (a.status IN ('booked','confirmed') AND a.starts_at >= ?) OR (a.status = 'done' AND a.starts_at >= p.recall_date)
          )) THEN 1 ELSE 0 END AS has_booking
        FROM patients p WHERE p.recall_date BETWEEN ? AND ? AND p.email IS NOT NULL`)
      .bind(now.toISOString(), addDays(today, -13), today).all<RecallRow>()
    : none;
  const md = today.slice(5, 10);
  const birthdays = on("birthday")
    ? db.prepare(`SELECT p.birthday, ${P} FROM patients p WHERE substr(p.birthday, 6, 5) IN (?, ?) AND p.email IS NOT NULL`)
      .bind(md, md === "02-28" ? "02-29" : md).all<BirthdayRow>()
    : none;
  const leads = on("lead_followup")
    ? db.prepare(`SELECT l.id AS lead_id, l.name, l.email, l.stage, l.created_at,
          CASE WHEN EXISTS (SELECT 1 FROM email_suppressions s WHERE s.email = lower(trim(l.email)) AND s.unsubscribed_at IS NOT NULL)
            OR EXISTS (SELECT 1 FROM patients p WHERE (p.id = l.patient_id OR lower(trim(p.email)) = lower(trim(l.email))) AND p.email_unsubscribed_at IS NOT NULL)
          THEN 1 ELSE 0 END AS blocked
        FROM leads l WHERE l.stage IN ('new','contacted') AND l.source != 'test_chat' AND l.email IS NOT NULL AND l.created_at >= ? AND l.created_at <= ?`)
      .bind(iso(-73 * H), iso(-24 * H + 60_000)).all<LeadRow>()
    : none;

  const [a, n, v, r, b, l] = await Promise.all([appointments, noShows, visits, recalls, birthdays, leads]);
  return { appointments: a.results, noShows: n.results, visits: v.results, recalls: r.results, birthdays: b.results, leads: l.results };
}

export interface RunResult { due: number; sent: number; failed: number; promo: number; note?: string }

/** One pass of the sender. Used by the cron and by the "Send due emails now" button. */
export async function runDue(env: Env, now: Date): Promise<RunResult> {
  const templates = await loadTemplates(env);
  const on = (a: Automation) => templates.get(a)?.enabled === 1;
  const anyAuto = AUTOMATIONS.some((a) => a !== "promo" && on(a));
  const day = isDaytime(now);
  const queued = day
    ? await env.DB.prepare("SELECT 1 AS x FROM email_log WHERE status = 'queued' LIMIT 1").first<{ x: number }>()
    : null;
  if (!anyAuto && !queued) return { due: 0, sent: 0, failed: 0, promo: 0 };

  const base = await getBaseUrl(env);
  if (!base) return { due: 0, sent: 0, failed: 0, promo: 0, note: "Open the Emails page once so the app knows its own address." };

  // Every patient needs a token for the unsubscribe link. No-op once filled.
  await env.DB.prepare("UPDATE patients SET unsubscribe_token = lower(hex(randomblob(16))) WHERE unsubscribe_token IS NULL AND email IS NOT NULL").run();

  let due: Due[] = [];
  if (anyAuto) {
    const sentRows = await env.DB.prepare("SELECT dedupe_key FROM email_log WHERE dedupe_key IS NOT NULL AND sent_at >= ?")
      .bind(new Date(now.getTime() - 40 * 86_400_000).toISOString()).all<{ dedupe_key: string }>();
    const sent = new Set(sentRows.results.map((r) => r.dedupe_key));
    const enabled = Object.fromEntries(AUTOMATIONS.map((a) => [a, on(a)])) as Record<Automation, boolean>;
    due = collectDue({ enabled, sent, ...(await loadCandidates(env, now, on)) }, now);
  }

  const settings = await getSettings(env);
  const sender = await resolveSender(env);
  const cv = clinicVars(settings);
  let budget = MAX_SENDS_PER_RUN;
  let sentN = 0;
  let failed = 0;

  for (const d of due) {
    if (budget <= 0) break;
    const t = templates.get(d.automation)!;
    const token = d.patientId ? d.unsubToken : await leadToken(env, d.to);
    if (!token) continue; // token fills on the next run
    const url = unsubUrl(base, token);
    const vars = { ...cv, ...d.vars };
    const r = await sendAndLog(env, {
      automation: d.automation, to: d.to, patientId: d.patientId, leadId: d.leadId, dedupeKey: d.dedupeKey,
      subject: render(t.subject, vars), text: render(t.body, vars) + footer(settings.clinic_name, url), headers: unsubHeaders(url),
    }, sender);
    if (r.status === "skipped") continue;
    budget--;
    if (r.status === "failed") failed++; else sentN++;
  }

  // Promo queue: already claimed at queue time, so only the status changes here.
  let promo = 0;
  if (queued && budget > 0) {
    const rows = await env.DB.prepare(
      `SELECT l.id, l.to_email, l.patient_id, c.subject, c.body, p.first_name, p.last_name, p.email_consent,
              p.email_unsubscribed_at, p.unsubscribe_token
         FROM email_log l JOIN email_campaigns c ON c.id = l.campaign_id LEFT JOIN patients p ON p.id = l.patient_id
        WHERE l.status = 'queued' ORDER BY l.id LIMIT ?`,
    ).bind(budget).all<{
      id: number; to_email: string; patient_id: number | null; subject: string; body: string; first_name: string | null;
      last_name: string | null; email_consent: number | null; email_unsubscribed_at: string | null; unsubscribe_token: string | null;
    }>();
    for (const q of rows.results) {
      const ok = q.patient_id && Number(q.email_consent) === 1 && !q.email_unsubscribed_at && q.unsubscribe_token;
      if (!ok) {
        await env.DB.prepare("UPDATE email_log SET status = 'skipped', error = ? WHERE id = ?")
          .bind("Patient unsubscribed or has no email consent.", q.id).run();
        continue;
      }
      const url = unsubUrl(base, q.unsubscribe_token!);
      const vars: MergeVars = {
        ...cv, first_name: q.first_name ?? "", patient_name: `${q.first_name ?? ""} ${q.last_name ?? ""}`.trim(), date: longDate(manilaDate(now)),
      };
      const subject = render(q.subject, vars);
      const r = await deliver(sender, { to: q.to_email, subject, text: render(q.body, vars) + footer(settings.clinic_name, url), headers: unsubHeaders(url) });
      await env.DB.prepare(`UPDATE email_log SET status = ?, error = ?, provider_id = ?, subject = ?, sent_at = ${ISO_NOW} WHERE id = ?`)
        .bind(r.status, r.error ?? null, r.providerId ?? null, subject, q.id).run();
      promo++;
      if (r.status === "failed") failed++; else sentN++;
    }
  }
  return { due: due.length, sent: sentN, failed, promo };
}

export async function cron(env: Env, now: Date): Promise<void> {
  const r = await runDue(env, now);
  if (r.note) console.warn(`emails cron: ${r.note}`);
}

// ---------------------------------------------------------------- API (behind login)

routes.use("*", async (c, next) => {
  await saveBaseUrl(c);
  await next();
});

/** Mode banner + numbers for the top of the Emails page. */
routes.get("/summary", async (c) => {
  const sender = await resolveSender(c.env);
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const counts = await c.env.DB.prepare("SELECT status, COUNT(*) AS n FROM email_log WHERE sent_at >= ? GROUP BY status")
    .bind(since).all<{ status: string; n: number }>();
  return c.json({
    mode: isMock(sender) ? "mock" : "live",
    from: sender.from,
    last7: Object.fromEntries(counts.results.map((r) => [r.status, r.n])),
  });
});

routes.get("/templates", async (c) => {
  const map = await loadTemplates(c.env);
  const lastRows = await c.env.DB.prepare("SELECT automation, MAX(sent_at) AS last_at, COUNT(*) AS n FROM email_log GROUP BY automation")
    .all<{ automation: string; last_at: string; n: number }>();
  const last = new Map(lastRows.results.map((r) => [r.automation, r]));
  return c.json({
    fields: MERGE_FIELDS,
    templates: AUTOMATIONS.map((a) => {
      const t = map.get(a)!;
      return {
        automation: a, label: TEMPLATE_DEFAULTS[a].label, when: TEMPLATE_DEFAULTS[a].when,
        subject: t.subject, body: t.body, enabled: t.enabled === 1, updated_at: t.updated_at,
        last_sent_at: last.get(a)?.last_at ?? null, total_sent: last.get(a)?.n ?? 0,
        is_default: t.subject === TEMPLATE_DEFAULTS[a].subject && t.body === TEMPLATE_DEFAULTS[a].body,
      };
    }),
  });
});

function automationParam(c: Ctx): Automation {
  const a = c.req.param("automation");
  if (!isAutomation(a)) notFound("No such email.");
  return a;
}

routes.put("/templates/:automation", async (c) => {
  const a = automationParam(c);
  const b = await readJson<{ subject?: unknown; body?: unknown; enabled?: unknown }>(c.req);
  await loadTemplates(c.env);
  if (b.subject !== undefined || b.body !== undefined) {
    const t = checkText(str(b.subject), str(b.body));
    await c.env.DB.prepare(`UPDATE email_templates SET subject = ?, body = ?, updated_at = ${ISO_NOW} WHERE automation = ?`)
      .bind(t.subject, t.body, a).run();
  }
  if (b.enabled !== undefined) {
    if (a === "promo") badRequest("The promo email is sent by hand. It has no on/off switch.");
    await c.env.DB.prepare(`UPDATE email_templates SET enabled = ?, updated_at = ${ISO_NOW} WHERE automation = ?`)
      .bind(b.enabled ? 1 : 0, a).run();
  }
  return c.json({ ok: true });
});

routes.post("/templates/:automation/reset", async (c) => {
  const a = automationParam(c);
  await loadTemplates(c.env);
  await c.env.DB.prepare(`UPDATE email_templates SET subject = ?, body = ?, updated_at = ${ISO_NOW} WHERE automation = ?`)
    .bind(TEMPLATE_DEFAULTS[a].subject, TEMPLATE_DEFAULTS[a].body, a).run();
  return c.json({ ok: true, subject: TEMPLATE_DEFAULTS[a].subject, body: TEMPLATE_DEFAULTS[a].body });
});

/** Made-up patient for previews and tests. Never a real patient's data. */
async function sampleVars(env: Env, a: Automation): Promise<MergeVars> {
  const s = await getSettings(env);
  const today = manilaDate(new Date());
  const appt = `${addDays(today, a === "appointment_reminder" ? 1 : 0)}T02:00:00.000Z`; // 10:00 AM Manila
  const date =
    a === "appointment_reminder" || a === "appointment_reminder_2h" || a === "no_show" ? longDate(manilaDate(appt))
      : a === "post_treatment" ? longDate(addDays(today, -1))
        : longDate(today);
  return {
    ...clinicVars(s), first_name: "Maria", patient_name: "Maria Santos", date,
    time: a.startsWith("appointment_reminder") || a === "no_show" ? "10:00 AM" : "",
  };
}

async function previewOf(c: Ctx) {
  const b = await readJson<{ automation?: unknown; subject?: unknown; body?: unknown }>(c.req);
  const a = isAutomation(b.automation) ? b.automation : "promo";
  const subject = str(b.subject) ?? "";
  const body = str(b.body) ?? "";
  const vars = await sampleVars(c.env, a);
  const base = (await getBaseUrl(c.env)) ?? new URL(c.req.url).origin;
  const url = unsubUrl(base, "sample");
  return {
    a, rawSubject: subject, rawBody: body, url,
    subject: render(subject, vars), text: render(body, vars) + footer(vars.clinic_name ?? "", url),
    unknown: unknownFields(`${subject}\n${body}`),
  };
}

routes.post("/preview", async (c) => {
  const p = await previewOf(c);
  return c.json({ subject: p.subject, text: p.text, unknown: p.unknown, sample: "Maria Santos (sample patient)" });
});

/** "Send test to me": goes to the logged-in dentist's email. */
routes.post("/test", async (c) => {
  const p = await previewOf(c);
  checkText(p.rawSubject || null, p.rawBody || null);
  const me = await c.env.DB.prepare("SELECT email FROM users WHERE id = ?").bind(c.get("userId")).first<{ email: string }>();
  const to = me?.email || (await getSetting(c.env, "alert_email"));
  if (!to) badRequest("Add your email in Settings first.");
  const r = await sendAndLog(c.env, {
    automation: `test:${p.a}`, to, subject: `[Test] ${p.subject}`, text: p.text, headers: unsubHeaders(p.url),
  });
  const msg = r.status === "sent" ? `Test sent to ${to}.`
    : r.status === "mocked" ? `Test mode: logged for ${to}, not sent. Add the Resend key in Settings to send real emails.`
      : `Could not send: ${r.error ?? "unknown error"}`;
  return c.json({ status: r.status, to, message: msg });
});

// ---------- promo

routes.get("/segments/count", async (c) => {
  const seg = parseSegment(c.req.query("segment"));
  if (!seg) badRequest("Pick who gets this email.");
  const row = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM patients p WHERE ${seg.where}`).bind(...seg.params).first<{ n: number }>();
  const all = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM patients p WHERE ${EMAILABLE_SQL}`).first<{ n: number }>();
  return c.json({ count: row?.n ?? 0, emailable: all?.n ?? 0, label: seg.label });
});

routes.post("/promo", async (c) => {
  const b = await readJson<{ segment?: unknown; subject?: unknown; body?: unknown }>(c.req);
  const seg = parseSegment(str(b.segment));
  if (!seg) badRequest("Pick who gets this email.");
  const t = checkText(str(b.subject), str(b.body));
  const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM patients p WHERE ${seg.where}`).bind(...seg.params).first<{ n: number }>();
  if (!n?.n) badRequest("No patients in this group can get emails.");
  const camp = await c.env.DB.prepare("INSERT INTO email_campaigns (segment, subject, body, total) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(str(b.segment), t.subject, t.body, n.n).first<{ id: number }>();
  const id = camp!.id;
  const q = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO email_log (patient_id, automation, dedupe_key, to_email, subject, status, campaign_id)
     SELECT p.id, 'promo', 'promo:' || ? || ':patient:' || p.id, trim(p.email), ?, 'queued', ? FROM patients p WHERE ${seg.where}`,
  ).bind(String(id), t.subject, id, ...seg.params).run();
  await c.env.DB.prepare("UPDATE email_campaigns SET total = ? WHERE id = ?").bind(q.meta.changes, id).run();
  return c.json({ id, queued: q.meta.changes, label: seg.label });
});

routes.get("/campaigns", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT c.id, c.segment, c.subject, c.total, c.created_at,
            SUM(CASE WHEN l.status = 'queued' THEN 1 ELSE 0 END) AS queued,
            SUM(CASE WHEN l.status IN ('sent','mocked') THEN 1 ELSE 0 END) AS done,
            SUM(CASE WHEN l.status = 'failed' THEN 1 ELSE 0 END) AS failed,
            SUM(CASE WHEN l.status = 'skipped' THEN 1 ELSE 0 END) AS skipped
       FROM email_campaigns c LEFT JOIN email_log l ON l.campaign_id = c.id
      GROUP BY c.id ORDER BY c.id DESC LIMIT 30`,
  ).all<{ segment: string }>();
  return c.json({ campaigns: rows.results.map((r) => ({ ...r, segment_label: parseSegment(r.segment)?.label ?? r.segment })) });
});

routes.post("/campaigns/:id/cancel", async (c) => {
  const id = num(c.req.param("id"));
  const r = await c.env.DB.prepare("UPDATE email_log SET status = 'skipped', error = 'Cancelled' WHERE campaign_id = ? AND status = 'queued'")
    .bind(id).run();
  return c.json({ cancelled: r.meta.changes });
});

// ---------- log

routes.get("/log", async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.automation) {
    if (q.automation === "test") where.push("l.automation LIKE 'test:%'");
    else { where.push("l.automation = ?"); params.push(q.automation); }
  }
  if (q.status) { where.push("l.status = ?"); params.push(q.status); }
  if (q.q) {
    where.push("(l.to_email LIKE ? OR l.subject LIKE ? OR (p.first_name || ' ' || p.last_name) LIKE ? OR ld.name LIKE ?)");
    const like = `%${q.q.trim()}%`;
    params.push(like, like, like, like);
  }
  if (q.patient_id) { where.push("l.patient_id = ?"); params.push(Number(q.patient_id)); }
  // from/to are Manila dates (YYYY-MM-DD)
  if (q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from)) { where.push("l.sent_at >= ?"); params.push(new Date(`${q.from}T00:00:00+08:00`).toISOString()); }
  if (q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to)) { where.push("l.sent_at < ?"); params.push(new Date(`${addDays(q.to, 1)}T00:00:00+08:00`).toISOString()); }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(num(q.limit) ?? 50, 1), 200);
  const offset = Math.max(num(q.offset) ?? 0, 0);
  const from = "FROM email_log l LEFT JOIN patients p ON p.id = l.patient_id LEFT JOIN leads ld ON ld.id = l.lead_id";
  const total = await c.env.DB.prepare(`SELECT COUNT(*) AS n ${from} ${w}`).bind(...params).first<{ n: number }>();
  const rows = await c.env.DB.prepare(
    `SELECT l.id, l.automation, l.to_email, l.subject, l.status, l.error, l.sent_at, l.patient_id, l.lead_id, l.campaign_id,
            p.first_name, p.last_name, ld.name AS lead_name
       ${from} ${w} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
  ).bind(...params, limit, offset).all();
  return c.json({ rows: rows.results, total: total?.n ?? 0 });
});

/** "Send due emails now": the same pass the cron runs every 5 minutes. */
routes.post("/run", async (c) => c.json(await runDue(c.env, new Date())));

// ---------------------------------------------------------------- public unsubscribe (no login)

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

function page(title: string, inner: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title><style>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f4f8f8;color:#16302f;font-size:18px;line-height:1.5}
main{max-width:480px;margin:12vh auto;background:#fff;border:1px solid #dde8e7;border-radius:14px;padding:32px}
h1{font-size:24px;margin:0 0 12px}p{margin:0 0 16px;color:#3c5554}
button{font:inherit;font-weight:600;background:#0f8b84;color:#fff;border:0;border-radius:10px;padding:12px 20px;cursor:pointer}
</style></head><body><main>${inner}</main></body></html>`;
}

type Who = { kind: "patient"; id: number; unsubscribed: boolean } | { kind: "lead"; email: string; unsubscribed: boolean };

async function findToken(env: Env, token: string): Promise<Who | null> {
  if (!token || token.length < 8) return null;
  const p = await env.DB.prepare("SELECT id, email_unsubscribed_at FROM patients WHERE unsubscribe_token = ?").bind(token)
    .first<{ id: number; email_unsubscribed_at: string | null }>();
  if (p) return { kind: "patient", id: p.id, unsubscribed: !!p.email_unsubscribed_at };
  const s = await env.DB.prepare("SELECT email, unsubscribed_at FROM email_suppressions WHERE token = ?").bind(token)
    .first<{ email: string; unsubscribed_at: string | null }>();
  if (s) return { kind: "lead", email: s.email, unsubscribed: !!s.unsubscribed_at };
  return null;
}

async function unsubscribe(env: Env, who: Who): Promise<void> {
  if (who.kind === "patient") {
    await env.DB.prepare(`UPDATE patients SET email_unsubscribed_at = ${ISO_NOW}, email_consent = 0, updated_at = ${ISO_NOW} WHERE id = ? AND email_unsubscribed_at IS NULL`)
      .bind(who.id).run();
  } else {
    await env.DB.prepare(`UPDATE email_suppressions SET unsubscribed_at = ${ISO_NOW} WHERE email = ? AND unsubscribed_at IS NULL`)
      .bind(who.email).run();
  }
}

const BAD_LINK = page("Link not valid", "<h1>This link does not work</h1><p>Please call or message the clinic to stop emails.</p>");

publicRoutes.get(UNSUB_PATH, async (c) => {
  const token = c.req.query("t") ?? "";
  const who = await findToken(c.env, token);
  if (!who) return c.html(BAD_LINK, 404);
  const clinic = esc((await getSetting(c.env, "clinic_name")) || "the clinic");
  if (who.unsubscribed) return c.html(page("Unsubscribed", `<h1>You are unsubscribed</h1><p>You will not get more emails from ${clinic}.</p>`));
  // A button (POST) instead of a one-click GET, so link scanners in mail apps can't unsubscribe people by accident.
  return c.html(page("Unsubscribe", `<h1>Stop emails from ${clinic}?</h1><p>Click the button and we will stop sending you emails.</p>
<form method="post" action="${UNSUB_PATH}?t=${esc(encodeURIComponent(token))}"><button type="submit">Yes, unsubscribe me</button></form>`));
});

/** Form button and the List-Unsubscribe-Post one-click request from Gmail / Apple Mail. */
publicRoutes.post(UNSUB_PATH, async (c) => {
  const token = c.req.query("t") ?? "";
  const who = await findToken(c.env, token);
  if (!who) return c.html(BAD_LINK, 404);
  await unsubscribe(c.env, who);
  const clinic = esc((await getSetting(c.env, "clinic_name")) || "the clinic");
  return c.html(page("Unsubscribed", `<h1>You are unsubscribed</h1><p>You will not get more emails from ${clinic}.</p>`));
});
