import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { MiddlewareHandler } from "hono";
import type { AppEnv, Ctx } from "../env";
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

export async function sessionUserId(c: Ctx): Promise<number | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const row = await c.env.DB.prepare("SELECT user_id, expires_at FROM sessions WHERE id = ?")
    .bind(await sha256(token)).first<{ user_id: number; expires_at: string }>();
  if (!row || row.expires_at < new Date().toISOString()) return null;
  return row.user_id;
}

/** Blocks the request with 401 unless a valid session cookie is present. Sets c.var.userId. */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const uid = await sessionUserId(c);
  if (!uid) return c.json({ error: "Please log in" }, 401);
  c.set("userId", uid);
  await next();
};
