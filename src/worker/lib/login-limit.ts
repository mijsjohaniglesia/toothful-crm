import type { Env } from "../env";
import { sha256 } from "./crypto";

export const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60_000;

/** One IPv4 address, or one IPv6 /64 network (one home or office can use any address inside it). */
export function clientNetwork(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const gap = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...gap, ...right].slice(0, 4).map((p) => p.replace(/^0+(?=.)/, "")).join(":");
}

/**
 * Count one login attempt before the password check, so parallel requests cannot pass the limit.
 * Returns the key to clear after a correct login, or null when this network must wait.
 */
export async function takeLoginAttempt(env: Env, ip: string | undefined, now = Date.now()): Promise<string | null> {
  const client = await sha256(`login:${clientNetwork(ip ?? "unknown")}`);
  const [, row] = await env.DB.batch<{ attempts: number }>([
    env.DB.prepare("DELETE FROM login_attempts WHERE reset_at <= ?").bind(new Date(now).toISOString()),
    env.DB.prepare(
      "INSERT INTO login_attempts (client, attempts, reset_at) VALUES (?, 1, ?) " +
        "ON CONFLICT(client) DO UPDATE SET attempts = attempts + 1 RETURNING attempts",
    ).bind(client, new Date(now + WINDOW_MS).toISOString()),
  ]);
  return (row.results[0]?.attempts ?? 1) > MAX_ATTEMPTS ? null : client;
}

export async function clearLoginAttempts(env: Env, client: string): Promise<void> {
  await env.DB.prepare("DELETE FROM login_attempts WHERE client = ?").bind(client).run();
}
