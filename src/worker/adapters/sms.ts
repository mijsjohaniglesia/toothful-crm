import type { Env } from "../env";
import { getSecret, getSetting } from "../lib/settings";

/**
 * Movider SMS adapter (movider.co). With no API key + secret the adapter runs in mock mode: the caller
 * stores the message with status 'mocked' and nothing is sent.
 *
 * Send: POST https://api.movider.co/v1/sms, form-encoded api_key, api_secret, to, text, from (optional).
 * Inbound: Movider posts incoming texts for a two-way number to the callback URL set in its dashboard.
 * The URL carries a random token (Movider has no signature), see parseInboundSms for accepted shapes.
 */
const API = "https://api.movider.co/v1";

export interface SmsResult { status: "sent" | "mocked" | "failed"; id?: string; error?: string }

/** Any PH mobile form (0917…, +63917…, 63917…) → 63XXXXXXXXXX. Other numbers: digits only. Null when empty. */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  const ph = digits.match(/^(?:63|0)?(9\d{9})$/);
  if (ph) return `63${ph[1]}`;
  return digits.length >= 8 ? digits : null;
}

/** 63XXXXXXXXXX → 09XXXXXXXXX for display and leads. */
export function toLocal(e164: string): string {
  return /^639\d{9}$/.test(e164) ? `0${e164.slice(2)}` : e164;
}

async function creds(env: Env) {
  const key = await getSecret(env, "movider_api_key").catch(() => null);
  const secret = await getSecret(env, "movider_api_secret").catch(() => null);
  return key && secret ? { key, secret } : null;
}

export async function smsConfigured(env: Env): Promise<boolean> {
  return !!(await creds(env));
}

async function post(path: string, form: Record<string, string>) {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, body };
}

function errorText(body: Record<string, unknown>, status: number): string {
  const e = body.error as { description?: string; name?: string } | string | undefined;
  if (typeof e === "string") return e;
  return e?.description ?? e?.name ?? (body.message as string | undefined) ?? `HTTP ${status}`;
}

export async function sendSms(env: Env, to: string, text: string): Promise<SmsResult> {
  const c = await creds(env);
  if (!c) return { status: "mocked" };
  const number = toE164(to);
  if (!number) return { status: "failed", error: "Not a valid mobile number." };
  const from = await getSetting(env, "sms_from");
  try {
    const { res, body } = await post("/sms", {
      api_key: c.key, api_secret: c.secret, to: number, text, ...(from ? { from } : {}),
    });
    if (!res.ok) return { status: "failed", error: `Movider: ${errorText(body, res.status)}` };
    const ok = (body.phone_number_list as { message_id?: string }[] | undefined) ?? [];
    const bad = (body.bad_phone_number_list as { msg?: string; number?: string }[] | undefined) ?? [];
    if (!ok.length && bad.length) return { status: "failed", error: `Movider refused the number: ${bad[0].msg ?? "bad number"}` };
    return { status: "sent", id: ok[0]?.message_id };
  } catch (e) {
    return { status: "failed", error: String(e) };
  }
}

/** Settings "Save and test": checks the key + secret with the balance call. Sends nothing. */
export async function testMovider(key: string, secret: string): Promise<{ ok: boolean; message: string }> {
  try {
    const { res, body } = await post("/balance", { api_key: key, api_secret: secret });
    if (!res.ok) return { ok: false, message: `Movider said: ${errorText(body, res.status)}` };
    const bal = body.amount ?? body.balance ?? body.remaining_balance;
    return { ok: true, message: `Movider connected.${bal !== undefined ? ` Balance: ${bal}.` : ""}` };
  } catch (e) {
    return { ok: false, message: `Could not reach Movider: ${String(e)}` };
  }
}

export interface InboundSms { from: string; text: string; id: string | null }

/**
 * Read an inbound SMS from a webhook body. Accepts JSON or form data, one message or a list, and the
 * common field names (from / msisdn / sender / mobile, text / message / body / content, id / message_id).
 */
export function parseInboundSms(body: unknown): InboundSms[] {
  const list: unknown[] = Array.isArray(body) ? body
    : body && typeof body === "object" && Array.isArray((body as Record<string, unknown>).messages)
      ? ((body as Record<string, unknown>).messages as unknown[])
      : body && typeof body === "object" && (body as Record<string, unknown>).data && typeof (body as Record<string, unknown>).data === "object"
        ? [(body as Record<string, unknown>).data]
        : [body];
  const pick = (o: Record<string, unknown>, keys: string[]) => {
    for (const k of keys) {
      const v = o[k];
      if (typeof v === "string" && v.trim()) return v.trim();
      if (typeof v === "number") return String(v);
    }
    return null;
  };
  const out: InboundSms[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const from = toE164(pick(o, ["from", "msisdn", "sender", "mobile", "from_number", "phone_number", "source"]));
    const text = pick(o, ["text", "message", "body", "content", "msg"]);
    if (from && text) out.push({ from, text, id: pick(o, ["message_id", "id", "messageId", "mid"]) });
  }
  return out;
}
