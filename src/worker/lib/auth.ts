import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { MiddlewareHandler } from "hono";
import type { AppEnv, Ctx } from "../env";
import { canCall, type Role } from "../../shared/roles";
import { randomToken, sha256 } from "./crypto";

const COOKIE = "toothful_session";
const SESSION_DAYS = 30;

export async function createSession(c: Ctx, userId: number): Promise<void> {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await c.env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), userId, expires.toISOString()).run();
  setCookie(c, COOKIE, token, {
    httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", path: "/", expires,
  });
}

export async function destroySession(c: Ctx): Promise<void> {
  const token = getCookie(c, COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(await sha256(token)).run();
  deleteCookie(c, COOKIE, { path: "/" });
}

export interface SessionUser { id: number; email: string; name: string; role: Role }

export async function sessionUser(c: Ctx): Promise<SessionUser | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const row = await c.env.DB.prepare(
    "SELECT u.id, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at >= ? AND u.active = 1",
  ).bind(await sha256(token), new Date().toISOString()).first<SessionUser>();
  return row ?? null;
}

/** 401 without a valid session, 403 when the role may not use this route. Sets c.var.userId and c.var.role. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await sessionUser(c);
  if (!user) return c.json({ error: "Please log in" }, 401);
  if (!canCall(user.role, c.req.method, c.req.path)) return c.json({ error: "Your role cannot open this." }, 403);
  c.set("userId", user.id);
  c.set("role", user.role);
  await next();
};
