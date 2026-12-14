import { Hono } from "hono";
import type { AppEnv, Env } from "../env";
import { STAFF_ROLES, ROLE_LABEL, type Role, type StaffRole } from "../../shared/roles";
import { sendEmail } from "../adapters/resend";
import { createSession, requireAuth } from "../lib/auth";
import { hashPassword, randomToken, sha256 } from "../lib/crypto";
import { badRequest, notFound, readJson, str } from "../lib/http";
import { getSetting } from "../lib/settings";

/**
 * Staff accounts (owner only) and the public invite page.
 * An invite link holds a one-time token after "#", so the token does not reach server logs.
 * Only a hash of the token is stored. The same link type is used to reset a staff password.
 */
const INVITE_DAYS = 7;

interface StaffRow { id: number; name: string; email: string; role: StaffRole; active: number; password_hash: string; invite_expires_at: string | null }

const publicStaff = (r: StaffRow) => ({
  id: r.id, name: r.name, email: r.email, role: r.role,
  status: !r.active ? "off" : r.password_hash ? "active" : "invited",
  invite_expires_at: r.invite_expires_at,
});

function roleOrBad(v: unknown): StaffRole {
  if (!STAFF_ROLES.includes(v as StaffRole)) badRequest("Pick a role.");
  return v as StaffRole;
}

async function loadStaff(env: Env, rawId: string): Promise<StaffRow> {
  const row = await env.DB.prepare("SELECT * FROM users WHERE id = ? AND role != 'owner'").bind(Number(rawId)).first<StaffRow>();
  if (!row) notFound("Staff member not found");
  return row;
}

async function newToken() {
  const token = randomToken();
  return { token, hash: await sha256(token), expires: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString() };
}

/** Email the link when Resend is set up. The owner always gets the link to copy too. */
async function sendInvite(env: Env, to: { name: string; email: string }, link: string) {
  const clinic = (await getSetting(env, "clinic_name")) || "the clinic";
  const res = await sendEmail(env, {
    to: to.email,
    subject: `Your login for ${clinic}`,
    text: `Hi ${to.name},\n\nOpen this link to set your password for ${clinic}:\n${link}\n\nThe link works one time and ends after ${INVITE_DAYS} days. Do not share it.`,
  });
  return res.status;
}

export const staff = new Hono<AppEnv>();
staff.use("*", requireAuth);

staff.get("/", async (c) => {
  const rows = await c.env.DB.prepare("SELECT * FROM users WHERE role != 'owner' ORDER BY active DESC, name COLLATE NOCASE").all<StaffRow>();
  return c.json({ staff: rows.results.map(publicStaff) });
});

staff.post("/", async (c) => {
  const b = await readJson(c.req);
  const name = str(b.name);
  const email = str(b.email)?.toLowerCase();
  const role = roleOrBad(b.role);
  if (!name) badRequest("Enter the name.");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) badRequest("Enter a valid email.");
  const t = await newToken();
  const row = await c.env.DB.prepare(
    "INSERT INTO users (email, password_hash, name, role, invite_hash, invite_expires_at) VALUES (?, '', ?, ?, ?, ?) " +
      "ON CONFLICT(email) DO NOTHING RETURNING *",
  ).bind(email, name, role, t.hash, t.expires).first<StaffRow>();
  if (!row) badRequest("This email already has a login.");
  const link = `${new URL(c.req.url).origin}/invite#${t.token}`;
  return c.json({ member: publicStaff(row), link, email: await sendInvite(c.env, row, link) });
});

/** New link: for a lost invite, or for a forgotten password. The old password works until the link is used. */
staff.post("/:id/invite", async (c) => {
  const row = await loadStaff(c.env, c.req.param("id"));
  if (!row.active) badRequest("Turn on this login first.");
  const t = await newToken();
  await c.env.DB.prepare("UPDATE users SET invite_hash = ?, invite_expires_at = ? WHERE id = ?").bind(t.hash, t.expires, row.id).run();
  const link = `${new URL(c.req.url).origin}/invite#${t.token}`;
  return c.json({ link, email: await sendInvite(c.env, row, link) });
});

staff.patch("/:id", async (c) => {
  const row = await loadStaff(c.env, c.req.param("id"));
  const b = await readJson(c.req);
  const name = "name" in b ? str(b.name) : row.name;
  if (!name) badRequest("Enter the name.");
  const role = "role" in b ? roleOrBad(b.role) : row.role;
  if ("active" in b && typeof b.active !== "boolean") badRequest("active must be true or false");
  const active = "active" in b ? (b.active ? 1 : 0) : row.active;
  const stmts = [
    c.env.DB.prepare("UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?").bind(name, role, active, row.id),
  ];
  if (!active) {
    stmts.push(
      c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.id),
      c.env.DB.prepare("UPDATE users SET invite_hash = NULL, invite_expires_at = NULL WHERE id = ?").bind(row.id),
    );
  }
  await c.env.DB.batch(stmts);
  return c.json({ member: publicStaff(await loadStaff(c.env, String(row.id))) });
});

staff.delete("/:id", async (c) => {
  const row = await loadStaff(c.env, c.req.param("id"));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.id),
    c.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(row.id),
  ]);
  return c.json({ ok: true });
});

// ---------- invite page (public) ----------

const BAD_LINK = "This link is not valid. Ask the clinic owner for a new one.";
export const invite = new Hono<AppEnv>();

invite.post("/", async (c) => {
  const token = str((await readJson(c.req)).token);
  const row = token && await c.env.DB.prepare(
    "SELECT name, email, role FROM users WHERE invite_hash = ? AND invite_expires_at > ? AND active = 1",
  ).bind(await sha256(token), new Date().toISOString()).first<{ name: string; email: string; role: Role }>();
  if (!row) badRequest(BAD_LINK);
  return c.json({ name: row.name, email: row.email, role: ROLE_LABEL[row.role], clinicName: await getSetting(c.env, "clinic_name") });
});

invite.post("/accept", async (c) => {
  const b = await readJson(c.req);
  const token = str(b.token);
  const password = typeof b.password === "string" ? b.password : "";
  if (password.length < 8) badRequest("Password needs at least 8 characters.");
  if (!token) badRequest(BAD_LINK);
  // One statement, so the link can be used only once.
  const row = await c.env.DB.prepare(
    "UPDATE users SET password_hash = ?, invite_hash = NULL, invite_expires_at = NULL " +
      "WHERE invite_hash = ? AND invite_expires_at > ? AND active = 1 RETURNING id",
  ).bind(await hashPassword(password), await sha256(token), new Date().toISOString()).first<{ id: number }>();
  if (!row) badRequest(BAD_LINK);
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.id).run();
  await createSession(c, row.id);
  return c.json({ ok: true });
});
