import { Hono } from "hono";
import type { AppEnv } from "../env";
import { can } from "../../shared/roles";
import { createSession, destroySession, requireAuth, sessionUser } from "../lib/auth";
import { hashPassword, randomToken, verifyPassword } from "../lib/crypto";
import { badRequest, readJson, str } from "../lib/http";
import { clearLoginAttempts, takeLoginAttempt } from "../lib/login-limit";
import {
  DEFAULTS, SECRET_KEYS, type SecretKey, type SettingKey, getSecret, getSetting, getSettings,
  secretMasks, setSecret, setSetting,
} from "../lib/settings";
import { testOpenAI } from "../adapters/openai";
import { testResend } from "../adapters/resend";
import { testMetaToken } from "../adapters/messenger";
import { testMovider } from "../adapters/sms";
import { addDays, manilaToday } from "../lib/time";

/** Auth, first-run setup, settings, dashboard summary. Owned by the foundation, not a feature session. */
export const core = new Hono<AppEnv>();

// ---------- public ----------

/** App state for the SPA boot: is there a user yet, is setup done, am I logged in. */
core.get("/state", async (c) => {
  const user = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  const me = await sessionUser(c);
  return c.json({
    hasUser: (user?.n ?? 0) > 0,
    setupComplete: await getSetting(c.env, "setup_complete"),
    clinicName: await getSetting(c.env, "clinic_name"),
    me,
  });
});

/** Wizard step 1: creates the owner account. Only allowed when no user exists. */
core.post("/auth/register", async (c) => {
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
  if ((n?.n ?? 0) > 0) badRequest("An account already exists. Please log in.");
  const b = await readJson(c.req);
  const email = str(b.email)?.toLowerCase();
  const name = str(b.name);
  const password = typeof b.password === "string" ? b.password : "";
  if (!email || !email.includes("@")) badRequest("Enter a valid email.");
  if (!name) badRequest("Enter your name.");
  if (password.length < 8) badRequest("Password needs at least 8 characters.");
  const r = await c.env.DB.prepare(
    "INSERT INTO users (email, password_hash, name, role) SELECT ?, ?, ?, 'owner' WHERE NOT EXISTS (SELECT 1 FROM users) RETURNING id",
  ).bind(email, await hashPassword(password), name).first<{ id: number }>();
  if (!r) badRequest("An account already exists. Please log in.");
  const uid = r.id;
  await setSetting(c.env, "alert_email", email);
  await createSession(c, uid);
  return c.json({ ok: true });
});

core.post("/auth/login", async (c) => {
  const b = await readJson(c.req);
  const email = str(b.email)?.toLowerCase() ?? "";
  const password = typeof b.password === "string" ? b.password : "";
  const attempt = await takeLoginAttempt(c.env, c.req.header("CF-Connecting-IP"));
  if (!attempt) return c.json({ error: "Too many attempts. Wait 15 minutes, then try again." }, 429);
  const u = await c.env.DB.prepare("SELECT id, password_hash FROM users WHERE email = ? AND active = 1").bind(email)
    .first<{ id: number; password_hash: string }>();
  if (!u || !(await verifyPassword(password, u.password_hash))) {
    return c.json({ error: "Wrong email or password." }, 401);
  }
  await clearLoginAttempts(c.env, attempt);
  await createSession(c, u.id);
  return c.json({ ok: true });
});

core.post("/auth/logout", async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

// ---------- authed ----------
core.use("/settings/*", requireAuth);
core.use("/settings", requireAuth);
core.use("/setup/*", requireAuth);
core.use("/dashboard", requireAuth);
core.use("/auth/password", requireAuth);

core.post("/auth/password", async (c) => {
  const b = await readJson(c.req);
  const current = typeof b.current === "string" ? b.current : "";
  const next = typeof b.next === "string" ? b.next : "";
  if (next.length < 8) badRequest("New password needs at least 8 characters.");
  const u = await c.env.DB.prepare("SELECT password_hash FROM users WHERE id = ?").bind(c.var.userId).first<{ password_hash: string }>();
  if (!u || !(await verifyPassword(current, u.password_hash))) badRequest("Current password is wrong.");
  await c.env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(await hashPassword(next), c.var.userId).run();
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(c.var.userId).run();
  await createSession(c, c.var.userId);
  return c.json({ ok: true });
});

/** All plain settings + masked secrets + webhook info. */
core.get("/settings", async (c) => {
  const settings = await getSettings(c.env);
  if (!settings.meta_verify_token) {
    settings.meta_verify_token = randomToken(16);
    await setSetting(c.env, "meta_verify_token", settings.meta_verify_token);
  }
  if (!settings.sms_webhook_token) {
    settings.sms_webhook_token = randomToken(16);
    await setSetting(c.env, "sms_webhook_token", settings.sms_webhook_token);
  }
  const origin = new URL(c.req.url).origin;
  return c.json({
    settings,
    secrets: await secretMasks(c.env),
    webhookUrl: `${origin}/webhooks/messenger`,
    smsWebhookUrl: `${origin}/webhooks/sms/${settings.sms_webhook_token}`,
    emailWebhookUrl: `${origin}/webhooks/email`,
  });
});

/** Partial update of plain settings: body { key: value, ... }. Unknown keys are refused. */
core.put("/settings", async (c) => {
  const b = await readJson(c.req);
  for (const [k, v] of Object.entries(b)) {
    if (!(k in DEFAULTS) || k === "setup_complete" || k === "sms_webhook_token") badRequest(`Unknown setting: ${k}`);
    const want = typeof DEFAULTS[k as SettingKey];
    if (typeof v !== want) badRequest(`Setting ${k} must be a ${want}`);
    await setSetting(c.env, k as SettingKey, v as never);
  }
  return c.json({ ok: true, settings: await getSettings(c.env) });
});

/** Save one secret: body { key, value }. Empty value deletes it. */
core.put("/settings/secret", async (c) => {
  const b = await readJson(c.req);
  const key = b.key as SecretKey;
  if (!SECRET_KEYS.includes(key)) badRequest("Unknown key");
  await setSecret(c.env, key, typeof b.value === "string" ? b.value.trim() : "");
  return c.json({ ok: true, secrets: await secretMasks(c.env) });
});

/**
 * Test a connection. Body may carry an unsaved value; if not, the saved one is used.
 * { service: 'openai' } | { service: 'meta' } | { service: 'email', to }
 */
core.post("/settings/test", async (c) => {
  const b = await readJson(c.req);
  const service = b.service;
  if (service === "openai") {
    const key = str(b.value) ?? (await getSecret(c.env, "openai_api_key"));
    if (!key) badRequest("Paste the OpenAI key first.");
    const model = str(b.model) ?? (await getSetting(c.env, "openai_model"));
    return c.json(await testOpenAI(key, model));
  }
  if (service === "meta") {
    const token = str(b.value) ?? (await getSecret(c.env, "meta_page_token"));
    if (!token) badRequest("Paste the Page token first.");
    const r = await testMetaToken(token);
    if (r.ok && r.pageId) await setSetting(c.env, "meta_page_id", r.pageId);
    return c.json(r);
  }
  if (service === "email") {
    const key = str(b.value) ?? (await getSecret(c.env, "resend_api_key"));
    const from = str(b.from) ?? (await getSetting(c.env, "email_from"));
    const to = str(b.to) ?? (await getSetting(c.env, "alert_email"));
    if (!key) badRequest("Paste the email API key first.");
    if (!from) badRequest("Enter the sender address first.");
    if (!to) badRequest("Enter where to send the test.");
    return c.json(await testResend(key, from, to));
  }
  if (service === "sms") {
    const key = await getSecret(c.env, "movider_api_key");
    const sec = await getSecret(c.env, "movider_api_secret");
    if (!key || !sec) badRequest("Paste the Movider API key and secret first.");
    return c.json(await testMovider(key!, sec!));
  }
  badRequest("Unknown service");
});

core.post("/setup/complete", async (c) => {
  await setSetting(c.env, "setup_complete", true);
  return c.json({ ok: true });
});

/** Dashboard summary. Reads every module's tables directly so feature modules stay independent. */
core.get("/dashboard", async (c) => {
  const db = c.env.DB;
  const today = manilaToday();
  const dayStart = new Date(Date.parse(`${today}T00:00:00+08:00`)).toISOString();
  const dayEnd = new Date(Date.parse(`${today}T00:00:00+08:00`) + 86_400_000).toISOString();
  const [appts, recall, leads, needsReply, lowStock, expiring, patients] = await db.batch([
    db.prepare(
      "SELECT a.id, a.starts_at, a.duration_min, a.procedure, a.status, p.id AS patient_id, p.first_name, p.last_name " +
        "FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.starts_at >= ? AND a.starts_at < ? " +
        "AND a.status != 'cancelled' ORDER BY a.starts_at",
    ).bind(dayStart, dayEnd),
    db.prepare(
      "SELECT COUNT(*) AS n FROM patients WHERE status = 'recall_due' " +
        "OR (status = 'active' AND recall_date IS NOT NULL AND recall_date <= ?)",
    ).bind(today),
    db.prepare("SELECT COUNT(*) AS n FROM leads WHERE stage = 'new' AND source != 'test_chat'"),
    db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE needs_reply = 1"),
    db.prepare("SELECT COUNT(*) AS n FROM inventory_items WHERE archived = 0 AND quantity <= reorder_level"),
    db.prepare("SELECT COUNT(*) AS n FROM inventory_items WHERE archived = 0 AND expiry_date IS NOT NULL AND expiry_date <= ?")
      .bind(addDays(today, 30)),
    db.prepare("SELECT COUNT(*) AS n FROM patients WHERE status != 'lead'"),
  ]);
  const n = (r: D1Result) => (r.results[0] as { n: number } | undefined)?.n ?? 0;
  return c.json({
    today,
    appointments: appts.results,
    counts: {
      recallDue: n(recall),
      newLeads: can(c.var.role, "leads") ? n(leads) : 0, needsReply: can(c.var.role, "inbox") ? n(needsReply) : 0,
      lowStock: n(lowStock), expiringSoon: n(expiring), patients: n(patients),
    },
  });
});

/** Badge counts for the sidebar. */
core.get("/settings/badges", async (c) => {
  const db = c.env.DB;
  const [inbox, leads, stock] = await db.batch([
    db.prepare("SELECT COUNT(*) AS n FROM conversations WHERE needs_reply = 1"),
    db.prepare("SELECT COUNT(*) AS n FROM leads WHERE stage = 'new' AND source != 'test_chat'"),
    db.prepare(
      "SELECT COUNT(*) AS n FROM inventory_items WHERE archived = 0 AND (quantity <= reorder_level " +
        "OR (expiry_date IS NOT NULL AND expiry_date <= ?))",
    ).bind(addDays(manilaToday(), 30)),
  ]);
  const n = (r: D1Result) => (r.results[0] as { n: number } | undefined)?.n ?? 0;
  return c.json({
    inbox: can(c.var.role, "inbox") ? n(inbox) : 0, leads: can(c.var.role, "leads") ? n(leads) : 0, inventory: n(stock),
  });
});
