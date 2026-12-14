import type { Env } from "../env";
import { getSecret } from "../lib/settings";

/**
 * Meta Messenger Send API adapter. Owned by the chatbot module. Without a Page token the adapter runs in
 * mock mode: the message is stored in `messages` by the caller but not sent to Meta.
 */
const GRAPH = "https://graph.facebook.com/v21.0";

export interface SendResult { status: "sent" | "mocked" | "failed"; error?: string; id?: string }

/** Messenger caps one text message at 2000 characters. */
const MAX_TEXT = 2000;

export async function sendMessengerText(env: Env, psid: string, text: string): Promise<SendResult> {
  const token = await getSecret(env, "meta_page_token");
  if (!token) return { status: "mocked" };
  try {
    const res = await fetch(`${GRAPH}/me/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ recipient: { id: psid }, messaging_type: "RESPONSE", message: { text: text.slice(0, MAX_TEXT) } }),
    });
    const body = (await res.json().catch(() => ({}))) as { message_id?: string; error?: { message: string } };
    if (!res.ok) return { status: "failed", error: body.error?.message ?? `Meta ${res.status}` };
    return { status: "sent", id: body.message_id };
  } catch (e) {
    return { status: "failed", error: String(e) };
  }
}

/** Patient's name from Messenger (needs the Page token). Returns null in mock mode or on any error. */
export async function getMessengerName(env: Env, psid: string): Promise<string | null> {
  const token = await getSecret(env, "meta_page_token");
  if (!token) return null;
  try {
    const res = await fetch(`${GRAPH}/${encodeURIComponent(psid)}?fields=first_name,last_name`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const b = (await res.json()) as { first_name?: string; last_name?: string };
    const name = `${b.first_name ?? ""} ${b.last_name ?? ""}`.trim();
    return name || null;
  } catch {
    return null;
  }
}

/** Verify X-Hub-Signature-256 on webhook POSTs. With no app secret saved, only local development is accepted. */
export async function verifyMetaSignature(env: Env, rawBody: string, header: string | undefined, allowUnsigned = false): Promise<boolean> {
  const secret = await getSecret(env, "meta_app_secret");
  if (!secret) return allowUnsigned;
  if (!header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const want = header.slice(7);
  if (hex.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

type GraphBody = { id?: string; name?: string; error?: { message: string; code?: number } };

async function graphGet(path: string, token: string): Promise<{ ok: boolean; body: GraphBody }> {
  const res = await fetch(`${GRAPH}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = (await res.json().catch(() => ({}))) as GraphBody;
  return { ok: res.ok, body };
}

/**
 * Wizard "Test" button. Reading the Page name needs pages_read_engagement, which Messenger does not need,
 * so when Meta refuses the name we check the token against the Messenger profile (pages_messaging) instead.
 */
export async function testMetaToken(token: string): Promise<{ ok: boolean; message: string; pageId?: string }> {
  const me = await graphGet("/me?fields=id,name", token);
  if (me.ok && me.body.id) return { ok: true, message: `Connected to Page "${me.body.name}".`, pageId: me.body.id };
  if (me.body.error?.code === 190) return { ok: false, message: `The Page token is not valid: ${me.body.error.message}` };
  const profile = await graphGet("/me/messenger_profile?fields=greeting", token);
  if (profile.ok) {
    const id = await graphGet("/me?fields=id", token);
    return {
      ok: true,
      message: "Connected. The token can send and receive Messenger messages.",
      ...(id.ok && id.body.id ? { pageId: id.body.id } : {}),
    };
  }
  return { ok: false, message: profile.body.error?.message ?? me.body.error?.message ?? "Meta did not accept the token." };
}
