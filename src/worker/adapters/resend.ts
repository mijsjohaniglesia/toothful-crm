import type { Env } from "../env";
import { getSecret, getSetting } from "../lib/settings";

/**
 * Resend email adapter. Owned by the emails module. With no API key or no sender address the adapter
 * runs in mock mode: nothing leaves the Worker, the caller logs status 'mocked'.
 */
export interface OutgoingEmail { to: string; subject: string; text: string; html?: string; headers?: Record<string, string>; replyTo?: string }
export interface SendResult { status: "sent" | "mocked" | "failed"; providerId?: string; error?: string }

export interface Sender { key: string | null; from: string; replyTo: string }

/** Read the Resend key and sender once. Mock mode when either is missing. */
export async function resolveSender(env: Env): Promise<Sender> {
  const key = await getSecret(env, "resend_api_key").catch(() => null);
  const from = await getSetting(env, "email_from");
  const replyTo = await getSetting(env, "email_reply_to");
  return { key, from, replyTo };
}

export function isMock(s: Sender): boolean {
  return !s.key || !s.from;
}

/** Send with an already-resolved sender (saves settings reads when sending many). */
export async function deliver(s: Sender, email: OutgoingEmail): Promise<SendResult> {
  if (isMock(s)) return { status: "mocked" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${s.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: s.from, to: [email.to], subject: email.subject, text: email.text,
        ...(email.html ? { html: email.html } : {}),
        ...(email.replyTo || s.replyTo ? { reply_to: email.replyTo || s.replyTo } : {}),
        ...(email.headers ? { headers: email.headers } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) return { status: "failed", error: `Resend ${res.status}: ${body.message ?? "error"}` };
    return { status: "sent", providerId: body.id };
  } catch (e) {
    return { status: "failed", error: String(e) };
  }
}

export async function sendEmail(env: Env, email: OutgoingEmail): Promise<SendResult> {
  return deliver(await resolveSender(env), email);
}

/** Wizard "Send test email" button. */
export async function testResend(key: string, from: string, to: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject: "Toothful test email", text: "Your email setup works." }),
  });
  if (res.ok) return { ok: true, message: `Test email sent to ${to}.` };
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  return { ok: false, message: `Resend said ${res.status}: ${body.message ?? "error"}` };
}

// ---------- inbound (Resend Receiving) ----------

/**
 * Verify a Resend webhook (signed by Svix). Signed content is `${svix-id}.${svix-timestamp}.${raw body}`,
 * HMAC-SHA256 with the base64 part of the `whsec_...` secret; the header holds one or more `v1,<base64>`.
 * With no webhook secret saved, only local development is accepted, like the Messenger check.
 */
export async function verifyResendWebhook(
  secret: string | null, raw: string, h: { id?: string; timestamp?: string; signature?: string },
  allowUnsigned = false,
): Promise<boolean> {
  if (!secret) return allowUnsigned;
  if (!h.id || !h.timestamp || !h.signature) return false;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 5 * 60) return false;
  const keyB64 = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let keyBytes: Uint8Array<ArrayBuffer>;
  try {
    keyBytes = Uint8Array.from(atob(keyB64), (ch) => ch.charCodeAt(0));
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${h.id}.${h.timestamp}.${raw}`)));
  const expected = btoa(String.fromCharCode(...mac));
  return h.signature.split(" ").some((part) => {
    const [ver, sig] = part.split(",");
    if (ver !== "v1" || !sig || sig.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  });
}

export interface ReceivedEmail { from: string; subject: string; text: string; messageId: string | null }

/** GET /emails/receiving/:id (the webhook carries metadata only, not the body). */
export async function fetchReceivedEmail(key: string, id: string): Promise<{ text: string | null; html: string | null }> {
  const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`Resend ${res.status} reading received email`);
  const b = (await res.json()) as { text?: string | null; html?: string | null };
  return { text: b.text ?? null, html: b.html ?? null };
}

/** "Ana <ana@x.com>" → { name: "Ana", email: "ana@x.com" }. */
export function parseAddress(raw: string): { name: string | null; email: string } {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || null, email: m[2].trim().toLowerCase() };
  return { name: null, email: raw.trim().toLowerCase() };
}

/** Plain text from HTML, for emails with no text part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}

/** Drop the quoted earlier conversation ("On ... wrote:", "> ..." lines) so the inbox shows only the new reply. */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (/^On .+wrote:$/.test(t) || /^-{2,}\s*Original Message\s*-{2,}/i.test(t) || (/^From: .+/.test(t) && out.length > 0)) break;
    if (line.startsWith(">")) continue;
    out.push(line);
  }
  const t = out.join("\n").trim();
  return t || text.trim();
}
