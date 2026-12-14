import { Hono } from "hono";
import type { AppEnv, Env } from "../env";
import { chat, openaiConfigured, type ChatMessage } from "../adapters/openai";
import { getMessengerName, sendMessengerText, verifyMetaSignature } from "../adapters/messenger";
import {
  fetchReceivedEmail, htmlToText, parseAddress, sendEmail, stripQuotedReply, verifyResendWebhook,
} from "../adapters/resend";
import { parseInboundSms, sendSms, smsConfigured, toE164, toLocal } from "../adapters/sms";
import { randomToken } from "../lib/crypto";
import { badRequest, notFound, num, readJson, str } from "../lib/http";
import {
  DEFAULT_BOT_CHANNELS, getSecret, getSetting, getSettings, setSetting,
  type BotChannels, type BotMode, type Channel,
} from "../lib/settings";
import { nowIso } from "../lib/time";
import {
  DEFAULT_BOT_FAQ, DEFAULT_BOT_PROMPT, HANDOFF_REASONS, buildSystemMessage, handoffText, type HandoffReason,
} from "../lib/chatbot-prompt";
import { mockBotTurn, type BotTurn } from "../lib/chatbot-mock";
import { normalizeMobile, upsertLeadFromChat } from "./leads";

/**
 * Messenger webhook, bot replies, handoff, in-app inbox, test chat. Session E.
 *
 * Contract (see docs/ARCHITECTURE.md):
 * - `routes` is mounted at /api/chatbot behind requireAuth.
 * - `publicRoutes` is mounted at / with NO auth (webhooks, unsubscribe). Prefix paths yourself.
 * - `cron` runs every 5 minutes from the scheduled handler. Keep it idempotent.
 *
 * Test chats use conversations whose messenger_id starts with "test:"; nothing is sent to Meta for them,
 * and their leads have source 'test_chat'.
 *
 * Channels (migration 0060): one inbox for Messenger, SMS (Movider) and email (Resend). The thread key
 * stays in conversations.messenger_id: PSID | 'sms:<63...>' | 'email:<address>' | 'test:<token>'.
 * The bot runs per channel in mode auto (replies), draft (writes a reply the dentist approves) or off.
 */
export const routes = new Hono<AppEnv>();
export const publicRoutes = new Hono<AppEnv>();

const DAY_MS = 86_400_000;
const HISTORY_LIMIT = 20;
const TEST_PREFIX = "test:";

interface Conversation {
  id: number;
  messenger_id: string;
  display_name: string | null;
  lead_id: number | null;
  patient_id: number | null;
  bot_paused: number;
  paused_at: string | null;
  needs_reply: number;
  handoff_reason: string | null;
  last_patient_message_at: string | null;
  last_message_at: string | null;
  created_at: string;
  channel: Channel;
  address: string | null;
  draft_text: string | null;
}

const CHANNEL_LABEL: Record<Channel, string> = { messenger: "Messenger", sms: "SMS", email: "email" };
const CHANNELS: Channel[] = ["messenger", "sms", "email"];
const MODES: BotMode[] = ["auto", "draft", "off"];

/** Saved per-channel bot settings merged over the defaults (older rows may miss a channel). */
async function botChannels(env: Env): Promise<BotChannels> {
  const saved = (await getSetting(env, "bot_channels")) as Partial<BotChannels> | null;
  const out = { ...DEFAULT_BOT_CHANNELS };
  for (const ch of CHANNELS) {
    const v = saved?.[ch];
    if (v && MODES.includes(v.mode)) out[ch] = { mode: v.mode, note: typeof v.note === "string" ? v.note : "" };
  }
  return out;
}

const isTest = (conv: Conversation) => conv.messenger_id.startsWith(TEST_PREFIX);

async function getConversation(env: Env, id: number | null): Promise<Conversation | null> {
  if (!id) return null;
  return env.DB.prepare("SELECT * FROM conversations WHERE id = ?").bind(id).first<Conversation>();
}

async function findOrCreateConversation(
  env: Env, messengerId: string, displayName: string | null, channel: Channel = "messenger", address: string | null = null,
): Promise<Conversation> {
  const existing = await env.DB.prepare("SELECT * FROM conversations WHERE messenger_id = ?").bind(messengerId).first<Conversation>();
  if (existing) return existing;
  const patientId = await findPatientId(env, channel, address);
  await env.DB.prepare("INSERT OR IGNORE INTO conversations (messenger_id, display_name, channel, address, patient_id) VALUES (?, ?, ?, ?, ?)")
    .bind(messengerId, displayName, channel, address, patientId).run();
  return (await env.DB.prepare("SELECT * FROM conversations WHERE messenger_id = ?").bind(messengerId).first<Conversation>())!;
}

/** Link an SMS/email thread to a patient with the same mobile (last 10 digits) or email. */
async function findPatientId(env: Env, channel: Channel, address: string | null): Promise<number | null> {
  if (!address) return null;
  if (channel === "sms") {
    const last10 = address.replace(/\D/g, "").slice(-10);
    if (last10.length < 10) return null;
    const r = await env.DB.prepare(
      "SELECT id FROM patients WHERE replace(replace(replace(replace(mobile, ' ', ''), '-', ''), '+', ''), '.', '') LIKE ? ORDER BY id DESC LIMIT 1",
    ).bind(`%${last10}`).first<{ id: number }>();
    return r?.id ?? null;
  }
  if (channel === "email") {
    const r = await env.DB.prepare("SELECT id FROM patients WHERE lower(email) = ? ORDER BY id DESC LIMIT 1")
      .bind(address.toLowerCase()).first<{ id: number }>();
    return r?.id ?? null;
  }
  return null;
}

const threadKey = (channel: Channel, address: string) => `${channel}:${address}`;

async function storeMessage(
  env: Env, convId: number, sender: "patient" | "bot" | "dentist", text: string, metaId: string | null = null,
  extra: { subject?: string | null; status?: string | null } = {},
) {
  const at = nowIso();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO messages (conversation_id, sender, text, meta_message_id, sent_at, subject, status) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(convId, sender, text, metaId, at, extra.subject ?? null, extra.status ?? null),
    sender === "patient"
      ? env.DB.prepare("UPDATE conversations SET last_message_at = ?, last_patient_message_at = ? WHERE id = ?").bind(at, at, convId)
      : env.DB.prepare("UPDATE conversations SET last_message_at = ? WHERE id = ?").bind(at, convId),
  ]);
}

/** Subject for an outgoing email in this thread: "Re: <patient's last subject>" or a clinic default. */
async function replySubject(env: Env, conv: Conversation): Promise<string> {
  const last = await env.DB.prepare(
    "SELECT subject FROM messages WHERE conversation_id = ? AND subject IS NOT NULL ORDER BY id DESC LIMIT 1",
  ).bind(conv.id).first<{ subject: string }>();
  if (last?.subject) return /^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`;
  const clinic = await getSetting(env, "clinic_name");
  return `Message from ${clinic || "the clinic"}`;
}

interface SendOutcome { status: "sent" | "mocked" | "failed"; id?: string; error?: string }

/** Send on the thread's channel (never for test chats), then store. Failed sends are not stored. */
async function sendAndStore(env: Env, conv: Conversation, sender: "bot" | "dentist", text: string, subjectIn?: string | null): Promise<SendOutcome> {
  let res: SendOutcome;
  let subject: string | null = null;
  if (conv.channel === "email") subject = subjectIn?.trim() || (await replySubject(env, conv));
  if (isTest(conv)) res = { status: "mocked" };
  else if (conv.channel === "sms") res = await sendSms(env, conv.address ?? "", text);
  else if (conv.channel === "email") {
    const inbound = await getSetting(env, "email_inbound_address");
    const lastId = await env.DB.prepare(
      "SELECT meta_message_id FROM messages WHERE conversation_id = ? AND sender = 'patient' AND meta_message_id LIKE '<%' ORDER BY id DESC LIMIT 1",
    ).bind(conv.id).first<{ meta_message_id: string }>();
    const r = await sendEmail(env, {
      to: conv.address ?? "", subject: subject!, text,
      ...(inbound ? { replyTo: inbound } : {}),
      ...(lastId ? { headers: { "In-Reply-To": lastId.meta_message_id, References: lastId.meta_message_id } } : {}),
    });
    res = { status: r.status, id: r.providerId, error: r.error };
  } else res = await sendMessengerText(env, conv.messenger_id, text);
  if (res.status === "failed") console.error(`${conv.channel} send failed for conversation ${conv.id}: ${res.error}`);
  else await storeMessage(env, conv.id, sender, text, res.id ?? null, { subject, status: res.status });
  return res;
}

// ---------- the bot ----------

function parseTurn(raw: string): BotTurn | null {
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : raw) as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === "string" && v.trim() && v.trim().toLowerCase() !== "null" ? v.trim() : null);
    const reason = s(j.handoff_reason);
    return {
      reply: s(j.reply) ?? "",
      name: s(j.name),
      mobile: s(j.mobile),
      concern: s(j.concern),
      handoff: j.handoff === true || j.handoff === "true",
      handoff_reason: reason && reason in HANDOFF_REASONS ? (reason as HandoffReason) : null,
    };
  } catch {
    return null;
  }
}

function channelSection(conv: Conversation, note: string): string {
  const rules: Record<Channel, string> = {
    messenger: "This chat is on Facebook Messenger.",
    sms: "This chat is by SMS text message. Keep each reply under 300 characters. No emoji, no markdown. We already have the patient's mobile number, so do not ask for it.",
    email: "This conversation is by email. Write the reply as a short email body: greeting with the patient's name if known, 2 to 5 short sentences, then sign off with the clinic name. No markdown. We already have their email address. Ask for a mobile number only if we do not have it yet.",
  };
  return `\n\n## Channel\n${rules[conv.channel]}${note.trim() ? `\n\nExtra instructions for this channel from the clinic:\n${note.trim()}` : ""}`;
}

async function runBot(env: Env, conv: Conversation, latest: string, note = ""): Promise<BotTurn & { mock: boolean }> {
  const settings = await getSettings(env);
  const lead = conv.lead_id
    ? await env.DB.prepare("SELECT name, mobile, concern FROM leads WHERE id = ?").bind(conv.lead_id)
      .first<{ name: string | null; mobile: string | null; concern: string | null }>()
    : null;
  const known = {
    name: lead?.name ?? null,
    mobile: lead?.mobile ?? (conv.channel === "sms" && conv.address ? toLocal(conv.address) : null),
    concern: lead?.concern ?? null,
  };
  // History, oldest first, excluding the message we just stored.
  const hist = await env.DB.prepare(
    "SELECT sender, text FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?",
  ).bind(conv.id, HISTORY_LIMIT + 1).all<{ sender: string; text: string }>();
  const history = hist.results.reverse().slice(0, -1);

  if (!(await openaiConfigured(env))) {
    const patientLines = history.filter((h) => h.sender === "patient").map((h) => h.text);
    return { ...mockBotTurn(patientLines, known, latest), mock: true };
  }

  const messages: ChatMessage[] = [
    { role: "system", content: buildSystemMessage(settings, known) + channelSection(conv, note) },
    ...history.map((h): ChatMessage => ({
      role: h.sender === "patient" ? "user" : "assistant",
      content: h.sender === "dentist" ? `(The dentist wrote:) ${h.text}` : h.text,
    })),
    { role: "user", content: latest },
  ];
  try {
    const res = await chat(env, messages, { json: true });
    const turn = parseTurn(res.text);
    if (!turn) return { reply: "", name: null, mobile: null, concern: null, handoff: true, handoff_reason: "bot_error", mock: false };
    if (!turn.handoff && !turn.reply) return { ...turn, handoff: true, handoff_reason: "cannot_answer", mock: false };
    return { ...turn, mock: false };
  } catch (e) {
    console.error("OpenAI failed", e);
    return { reply: "", name: null, mobile: null, concern: null, handoff: true, handoff_reason: "bot_error", mock: false };
  }
}

async function sendHandoffAlert(env: Env, conv: Conversation, reason: HandoffReason, latest: string, origin: string | null) {
  const to = await getSetting(env, "alert_email");
  if (!to) return;
  const lead = conv.lead_id
    ? await env.DB.prepare("SELECT name, mobile, concern FROM leads WHERE id = ?").bind(conv.lead_id)
      .first<{ name: string | null; mobile: string | null; concern: string | null }>()
    : null;
  const who = lead?.name || conv.display_name || "A patient";
  const dedupeKey = `handoff_alert:conv:${conv.id}:${conv.paused_at}`;
  const seen = await env.DB.prepare("SELECT 1 FROM email_log WHERE dedupe_key = ?").bind(dedupeKey).first();
  if (seen) return;
  const subject = `${isTest(conv) ? "[Test] " : ""}${who} needs a reply on ${CHANNEL_LABEL[conv.channel]}`;
  const text = [
    `${who} needs a reply from you.`,
    `Reason: ${HANDOFF_REASONS[reason]}`,
    `Last message: "${latest.slice(0, 300)}"`,
    lead?.mobile ? `Mobile: ${lead.mobile}` : conv.channel === "sms" && conv.address ? `Mobile: ${toLocal(conv.address)}` : null,
    conv.channel === "email" && conv.address ? `Email: ${conv.address}` : null,
    lead?.concern ? `Concern: ${lead.concern}` : null,
    "",
    "The bot is paused in this chat. Reply from the Toothful inbox, then click Resume bot.",
    origin ? `Open the chat: ${origin}/inbox/${conv.id}` : null,
  ].filter((l) => l !== null).join("\n");
  const res = await sendEmail(env, { to, subject, text });
  await env.DB.prepare(
    "INSERT OR IGNORE INTO email_log (lead_id, automation, dedupe_key, to_email, subject, status, error, provider_id) VALUES (?, 'handoff_alert', ?, ?, ?, ?, ?, ?)",
  ).bind(conv.lead_id, dedupeKey, to, subject, res.status, res.error ?? null, res.providerId ?? null).run();
  if (res.status === "mocked") console.log("[mock email] handoff alert not sent: email is not set up");
}

/**
 * The full pipeline for one incoming patient message: store it, run the bot (per the channel's mode,
 * unless paused), capture the lead, hand off when needed, reply or save a draft. Shared by every webhook
 * and the test chat. Test chats run the bot in the mode of the channel they simulate.
 */
export async function handleIncoming(
  env: Env, convIn: Conversation, text: string, metaId: string | null, origin: string | null, subject: string | null = null,
) {
  await storeMessage(env, convIn.id, "patient", text, metaId, { subject });
  let conv = (await getConversation(env, convIn.id))!;
  const { mode, note } = (await botChannels(env))[conv.channel];

  if (conv.bot_paused || mode === "off") {
    // Dentist is handling this chat (or the bot is off on this channel). Flag it so the message is seen.
    await env.DB.prepare("UPDATE conversations SET needs_reply = 1, draft_text = NULL WHERE id = ?").bind(conv.id).run();
    return { replied: false, paused: !!conv.bot_paused, bot_off: mode === "off" };
  }

  const turn = await runBot(env, conv, text, note);
  const source = isTest(conv) ? "test_chat" : conv.channel;
  const contact = conv.channel === "sms" && conv.address ? toLocal(conv.address) : null;
  // SMS and email give the contact for free; still make a lead only once the bot learns a name or concern.
  const learned = !!(turn.name || turn.mobile || turn.concern || conv.lead_id);
  if (learned) {
    await upsertLeadFromChat(env, conv, {
      name: turn.name,
      mobile: normalizeMobile(turn.mobile) ?? contact,
      concern: turn.concern,
      email: conv.channel === "email" ? conv.address : null,
    }, source);
  }
  conv = (await getConversation(env, conv.id))!;

  if (turn.handoff) {
    const reason = turn.handoff_reason ?? "cannot_answer";
    const at = nowIso();
    await env.DB.prepare(
      "UPDATE conversations SET bot_paused = 1, paused_at = ?, needs_reply = 1, handoff_reason = ?, draft_text = NULL WHERE id = ?",
    ).bind(at, reason, conv.id).run();
    conv = { ...conv, bot_paused: 1, paused_at: at, needs_reply: 1, handoff_reason: reason };
    const phone = await getSetting(env, "clinic_phone");
    const handoffMsg = `${turn.mock ? "(Test mode) " : ""}${handoffText(reason, phone)}`;
    // In draft mode nothing goes out without the dentist; the holding message becomes the draft.
    if (mode === "draft") await env.DB.prepare("UPDATE conversations SET draft_text = ? WHERE id = ?").bind(handoffMsg, conv.id).run();
    else await sendAndStore(env, conv, "bot", handoffMsg);
    await sendHandoffAlert(env, conv, reason, text, origin);
    return { replied: mode !== "draft", handoff: reason };
  }

  if (mode === "draft") {
    await env.DB.prepare("UPDATE conversations SET draft_text = ?, needs_reply = 1 WHERE id = ?").bind(turn.reply, conv.id).run();
    return { replied: false, drafted: true };
  }
  await sendAndStore(env, conv, "bot", turn.reply);
  return { replied: true };
}

/** Unsigned webhook posts are accepted only on a developer machine, never on a deployed app. */
function isLocal(url: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
}

// ---------- Messenger webhook (public) ----------

publicRoutes.get("/webhooks/messenger", async (c) => {
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token");
  const challenge = c.req.query("hub.challenge") ?? "";
  const want = await getSetting(c.env, "meta_verify_token");
  if (mode === "subscribe" && want && token === want) return c.text(challenge, 200);
  return c.text("Forbidden", 403);
});

interface MessagingEvent {
  sender?: { id: string };
  recipient?: { id: string };
  timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; app_id?: number; attachments?: unknown[] };
  postback?: { title?: string; payload?: string };
}

async function processWebhook(env: Env, body: { object?: string; entry?: { messaging?: MessagingEvent[] }[] }, origin: string) {
  if (body.object !== "page") return;
  for (const entry of body.entry ?? []) {
    for (const ev of entry.messaging ?? []) {
      try {
        const msg = ev.message;
        if (msg?.is_echo) {
          // A message the Page sent: our own bot/dentist reply (already stored), or the dentist typing in the Page inbox.
          const psid = ev.recipient?.id;
          if (!psid || !msg.text) continue;
          if (msg.mid && (await env.DB.prepare("SELECT 1 FROM messages WHERE meta_message_id = ?").bind(msg.mid).first())) continue;
          const conv = await env.DB.prepare("SELECT * FROM conversations WHERE messenger_id = ?").bind(psid).first<Conversation>();
          if (!conv) continue;
          // Our own sends come back as echoes too, sometimes before we stored the id. Skip same text sent in the last minute.
          const recent = await env.DB.prepare(
            "SELECT 1 FROM messages WHERE conversation_id = ? AND sender != 'patient' AND text = ? AND sent_at >= ?",
          ).bind(conv.id, msg.text, new Date(Date.now() - 60_000).toISOString()).first();
          if (recent) continue;
          await storeMessage(env, conv.id, "dentist", msg.text, msg.mid ?? null);
          await env.DB.prepare(
            "UPDATE conversations SET needs_reply = 0, bot_paused = 1, paused_at = COALESCE(paused_at, ?) WHERE id = ?",
          ).bind(nowIso(), conv.id).run();
          continue;
        }
        const psid = ev.sender?.id;
        if (!psid) continue;
        let text = msg?.text ?? ev.postback?.title ?? null;
        if (!text && msg?.attachments?.length) text = "(sent a photo or file)";
        if (!text) continue;
        if (msg?.mid && (await env.DB.prepare("SELECT 1 FROM messages WHERE meta_message_id = ?").bind(msg.mid).first())) continue; // Meta retry
        let conv = await env.DB.prepare("SELECT * FROM conversations WHERE messenger_id = ?").bind(psid).first<Conversation>();
        if (!conv) conv = await findOrCreateConversation(env, psid, await getMessengerName(env, psid));
        await handleIncoming(env, conv, text, msg?.mid ?? null, origin);
      } catch (e) {
        console.error("Messenger event failed", e);
      }
    }
  }
}

publicRoutes.post("/webhooks/messenger", async (c) => {
  const raw = await c.req.text();
  if (!(await verifyMetaSignature(c.env, raw, c.req.header("X-Hub-Signature-256"), isLocal(c.req.url)))) {
    return c.text("Bad signature", 401);
  }
  let body: Parameters<typeof processWebhook>[1];
  try {
    body = JSON.parse(raw);
  } catch {
    return c.text("Bad JSON", 400);
  }
  const origin = new URL(c.req.url).origin;
  // Answer Meta fast; do the work after the response.
  const work = processWebhook(c.env, body, origin).catch((e) => console.error("webhook failed", e));
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    await work;
  }
  return c.text("EVENT_RECEIVED", 200);
});

// ---------- SMS webhook (public, Movider) ----------

async function readAnyBody(req: Request): Promise<unknown> {
  const raw = await req.text();
  try {
    return JSON.parse(raw);
  } catch {
    return Object.fromEntries(new URLSearchParams(raw));
  }
}

async function processSms(env: Env, items: ReturnType<typeof parseInboundSms>, origin: string) {
  for (const m of items) {
    try {
      if (m.id && (await env.DB.prepare("SELECT 1 FROM messages WHERE meta_message_id = ?").bind(`sms:${m.id}`).first())) continue;
      const conv = await findOrCreateConversation(env, threadKey("sms", m.from), null, "sms", m.from);
      await handleIncoming(env, conv, m.text, m.id ? `sms:${m.id}` : null, origin);
    } catch (e) {
      console.error("SMS event failed", e);
    }
  }
}

/** Movider posts incoming texts here. GET works too, for providers that send query strings. */
publicRoutes.on(["GET", "POST"], "/webhooks/sms/:token", async (c) => {
  const want = await getSetting(c.env, "sms_webhook_token");
  if (!want || c.req.param("token") !== want) return c.text("Forbidden", 403);
  const body = c.req.method === "GET" ? c.req.query() : await readAnyBody(c.req.raw);
  const items = parseInboundSms(body);
  if (!items.length) return c.text("OK", 200);
  const work = processSms(c.env, items, new URL(c.req.url).origin).catch((e) => console.error("sms webhook failed", e));
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    await work;
  }
  return c.text("OK", 200);
});

// ---------- Email webhook (public, Resend Receiving) ----------

interface ResendReceived {
  type?: string;
  data?: { email_id?: string; from?: string; to?: string[]; subject?: string; message_id?: string };
}

async function processEmail(env: Env, ev: ResendReceived, origin: string) {
  const d = ev.data;
  if (ev.type !== "email.received" || !d?.email_id || !d.from) return;
  const msgKey = d.message_id || `resend:${d.email_id}`;
  if (await env.DB.prepare("SELECT 1 FROM messages WHERE meta_message_id = ?").bind(msgKey).first()) return; // retry
  const { name, email } = parseAddress(d.from);
  // Ignore mail from our own sender or inbound address (loops).
  const own = [await getSetting(env, "email_from"), await getSetting(env, "email_inbound_address")].map((a) => (a ? parseAddress(a).email : ""));
  if (own.includes(email)) return;
  const key = await getSecret(env, "resend_api_key");
  let text = "(email with no text)";
  if (key) {
    const body = await fetchReceivedEmail(key, d.email_id);
    const plain = body.text?.trim() ? body.text : body.html ? htmlToText(body.html) : "";
    if (plain.trim()) text = stripQuotedReply(plain).slice(0, 8000);
  }
  const conv = await findOrCreateConversation(env, threadKey("email", email), name, "email", email);
  await handleIncoming(env, conv, text, msgKey, origin, d.subject?.trim() || "(no subject)");
}

publicRoutes.post("/webhooks/email", async (c) => {
  const raw = await c.req.text();
  const signingKey = await getSecret(c.env, "resend_webhook_secret").catch(() => null);
  const ok = await verifyResendWebhook(signingKey, raw, {
    id: c.req.header("svix-id"), timestamp: c.req.header("svix-timestamp"), signature: c.req.header("svix-signature"),
  }, isLocal(c.req.url));
  if (!ok) return c.text("Bad signature", 401);
  let ev: ResendReceived;
  try {
    ev = JSON.parse(raw);
  } catch {
    return c.text("Bad JSON", 400);
  }
  const work = processEmail(c.env, ev, new URL(c.req.url).origin).catch((e) => console.error("email webhook failed", e));
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    await work;
  }
  return c.text("OK", 200);
});

// ---------- bot config (authed) ----------

routes.get("/config", async (c) => {
  const s = await getSettings(c.env);
  return c.json({
    bot_prompt: s.bot_prompt.trim() || DEFAULT_BOT_PROMPT,
    bot_faq: s.bot_faq.trim() || DEFAULT_BOT_FAQ,
    openai_model: s.openai_model,
    default_prompt: DEFAULT_BOT_PROMPT,
    default_faq: DEFAULT_BOT_FAQ,
    openai_configured: await openaiConfigured(c.env),
    meta_configured: !!(await getSecret(c.env, "meta_page_token")),
    sms_configured: await smsConfigured(c.env),
    email_configured: !!(await getSecret(c.env, "resend_api_key")) && !!s.email_from,
    email_inbound: !!s.email_inbound_address,
    bot_channels: await botChannels(c.env),
    clinic: { name: s.clinic_name, address: s.clinic_address, phone: s.clinic_phone },
  });
});

routes.put("/config", async (c) => {
  const b = await readJson(c.req);
  if (typeof b.bot_prompt === "string") await setSetting(c.env, "bot_prompt", b.bot_prompt.trim() === DEFAULT_BOT_PROMPT ? "" : b.bot_prompt.trim());
  if (typeof b.bot_faq === "string") await setSetting(c.env, "bot_faq", b.bot_faq.trim() === DEFAULT_BOT_FAQ ? "" : b.bot_faq.trim());
  if (b.bot_channels !== undefined) {
    const v = b.bot_channels as Record<string, { mode?: unknown; note?: unknown }> | null;
    if (!v || typeof v !== "object") badRequest("Bad channel settings.");
    const next = await botChannels(c.env);
    for (const ch of CHANNELS) {
      const x = v![ch];
      if (!x) continue;
      if (!MODES.includes(x.mode as BotMode)) badRequest(`Pick a bot mode for ${CHANNEL_LABEL[ch]}.`);
      next[ch] = { mode: x.mode as BotMode, note: typeof x.note === "string" ? x.note.trim().slice(0, 2000) : "" };
    }
    await setSetting(c.env, "bot_channels", next);
  }
  if (b.openai_model !== undefined) {
    const m = str(b.openai_model);
    if (!m) badRequest("Enter a model name.");
    await setSetting(c.env, "openai_model", m);
  }
  return c.json({ ok: true });
});

// ---------- test chat (authed) ----------

/** POST /api/chatbot/test { conversation_id?, text } → runs the real pipeline without Meta. */
routes.post("/test", async (c) => {
  const b = await readJson(c.req);
  const text = str(b.text);
  if (!text) badRequest("Type a message first.");
  let conv = await getConversation(c.env, num(b.conversation_id));
  if (conv && !isTest(conv)) badRequest("That is not a test chat.");
  if (!conv) {
    const ch = CHANNELS.includes(b.channel as Channel) ? (b.channel as Channel) : "messenger";
    conv = await findOrCreateConversation(c.env, `${TEST_PREFIX}${randomToken(9)}`, "Test chat", ch,
      ch === "sms" ? "639170000000" : ch === "email" ? "test.patient@example.com" : null);
  }
  const result = await handleIncoming(c.env, conv, text, null, new URL(c.req.url).origin,
    conv.channel === "email" ? "Question for the clinic" : null);
  return c.json({ ...result, ...(await threadPayload(c.env, conv.id)) });
});

/** DELETE /api/chatbot/test → removes every test chat and the leads they made (unless converted). */
routes.delete("/test", async (c) => {
  const db = c.env.DB;
  await db.batch([
    db.prepare("DELETE FROM leads WHERE source = 'test_chat' AND patient_id IS NULL"),
    db.prepare("DELETE FROM conversations WHERE messenger_id LIKE 'test:%'"),
  ]);
  return c.json({ ok: true });
});

// ---------- inbox (authed) ----------

async function threadPayload(env: Env, id: number) {
  const conversation = await env.DB.prepare(
    `SELECT cv.*, l.name AS lead_name, l.mobile AS lead_mobile, l.concern AS lead_concern, l.stage AS lead_stage,
            p.first_name AS patient_first_name, p.last_name AS patient_last_name
     FROM conversations cv LEFT JOIN leads l ON l.id = cv.lead_id LEFT JOIN patients p ON p.id = cv.patient_id
     WHERE cv.id = ?`,
  ).bind(id).first<Conversation & Record<string, unknown>>();
  if (!conversation) notFound("Chat not found");
  const msgs = await env.DB.prepare(
    "SELECT id, sender, text, sent_at, subject, status FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 300",
  ).bind(id).all();
  const last = conversation.last_patient_message_at;
  const windowClosesAt = last ? new Date(Date.parse(last) + DAY_MS).toISOString() : null;
  // Only Messenger has the 24-hour reply window. SMS and email can always be sent.
  const isMessenger = conversation.channel === "messenger" && !isTest(conversation);
  return {
    conversation: { ...conversation, is_test: isTest(conversation) },
    messages: msgs.results.reverse(),
    window: isMessenger
      ? { open: !!windowClosesAt && Date.parse(windowClosesAt) > Date.now(), closes_at: windowClosesAt }
      : { open: true, closes_at: null },
    reply_subject: conversation.channel === "email" ? await replySubject(env, conversation) : null,
  };
}

/** GET /api/chatbot/conversations?tests=1 → { conversations } — Needs reply first, then newest. */
routes.get("/conversations", async (c) => {
  const tests = c.req.query("tests") === "1";
  const channel = c.req.query("channel");
  const where: string[] = [];
  const args: unknown[] = [];
  if (!tests) where.push("cv.messenger_id NOT LIKE 'test:%'");
  if (channel && CHANNELS.includes(channel as Channel)) { where.push("cv.channel = ?"); args.push(channel); }
  const rows = await c.env.DB.prepare(
    `SELECT cv.id, cv.messenger_id, cv.display_name, cv.lead_id, cv.patient_id, cv.bot_paused, cv.needs_reply,
            cv.channel, cv.address, cv.draft_text IS NOT NULL AS has_draft,
            cv.handoff_reason, cv.last_message_at, cv.last_patient_message_at,
            l.name AS lead_name, l.stage AS lead_stage,
            p.first_name AS patient_first_name, p.last_name AS patient_last_name,
            (SELECT text FROM messages m WHERE m.conversation_id = cv.id ORDER BY m.id DESC LIMIT 1) AS last_text,
            (SELECT sender FROM messages m WHERE m.conversation_id = cv.id ORDER BY m.id DESC LIMIT 1) AS last_sender
     FROM conversations cv LEFT JOIN leads l ON l.id = cv.lead_id LEFT JOIN patients p ON p.id = cv.patient_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY cv.needs_reply DESC, COALESCE(cv.last_message_at, cv.created_at) DESC
     LIMIT 300`,
  ).bind(...args).all();
  return c.json({
    conversations: rows.results.map((r) => ({ ...r, is_test: String(r.messenger_id).startsWith(TEST_PREFIX) })),
  });
});

routes.get("/conversations/:id", async (c) => c.json(await threadPayload(c.env, num(c.req.param("id")) ?? 0)));

/** Dentist reply from the in-app inbox. Blocked outside Messenger's 24-hour window. */
routes.post("/conversations/:id/reply", async (c) => {
  const id = num(c.req.param("id"));
  const conv = await getConversation(c.env, id);
  if (!conv) notFound("Chat not found");
  const b = await readJson(c.req);
  const text = str(b.text);
  if (!text) badRequest("Type a reply first.");
  checkLength(conv.channel, text);
  if (conv.channel === "messenger" && !isTest(conv)) {
    const last = conv.last_patient_message_at;
    if (!last || Date.now() - Date.parse(last) > DAY_MS) {
      badRequest("It has been more than 24 hours since the patient's last message, so Messenger will not deliver a reply. Send an SMS or call the patient instead.");
    }
  }
  const res = await sendAndStore(c.env, conv, "dentist", text, str(b.subject));
  if (res.status === "failed") badRequest(`${CHANNEL_LABEL[conv.channel]} did not send it: ${res.error ?? "unknown error"}`);
  // The dentist took over: pause the bot so it does not talk over them (auto-resumes after 24 h).
  // Sending an approved bot draft keeps the bot as it was.
  if (b.from_draft === true) {
    await c.env.DB.prepare("UPDATE conversations SET needs_reply = 0, draft_text = NULL WHERE id = ?").bind(conv.id).run();
  } else {
    await c.env.DB.prepare(
      "UPDATE conversations SET needs_reply = 0, draft_text = NULL, bot_paused = 1, paused_at = COALESCE(paused_at, ?) WHERE id = ?",
    ).bind(nowIso(), conv.id).run();
  }
  if (conv.lead_id) {
    await c.env.DB.prepare("UPDATE leads SET stage = 'contacted', updated_at = ? WHERE id = ? AND stage = 'new'")
      .bind(nowIso(), conv.lead_id).run();
  }
  return c.json({ ...(await threadPayload(c.env, conv.id)), sent: res.status });
});

function checkLength(channel: Channel, text: string) {
  if (channel === "messenger" && text.length > 2000) badRequest("Messenger allows up to 2000 characters per message.");
  if (channel === "sms" && text.length > 900) badRequest("Keep SMS under 900 characters (about 6 texts).");
  if (channel === "email" && text.length > 20000) badRequest("That email is too long.");
}

/**
 * POST /api/chatbot/conversations { channel: 'sms'|'email', to, text, subject?, name?, patient_id? }
 * Start a new SMS or email thread (or add to the existing one for that number or address).
 * Messenger threads can only be started by the patient.
 */
routes.post("/conversations", async (c) => {
  const b = await readJson(c.req);
  const channel = b.channel as Channel;
  if (channel !== "sms" && channel !== "email") badRequest("Pick SMS or email.");
  const text = str(b.text);
  if (!text) badRequest("Type a message first.");
  checkLength(channel, text!);
  let address: string | null;
  if (channel === "sms") {
    address = toE164(str(b.to));
    if (!address) badRequest("Enter a valid mobile number.");
  } else {
    const e = str(b.to)?.toLowerCase() ?? "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) badRequest("Enter a valid email address.");
    address = e;
  }
  let conv = await findOrCreateConversation(c.env, threadKey(channel, address!), str(b.name), channel, address);
  const pid = num(b.patient_id);
  if (pid && !conv.patient_id) {
    await c.env.DB.prepare("UPDATE conversations SET patient_id = ? WHERE id = ?").bind(pid, conv.id).run();
    conv = (await getConversation(c.env, conv.id))!;
  }
  if (channel === "email" && !str(b.subject)) badRequest("Enter a subject.");
  const res = await sendAndStore(c.env, conv, "dentist", text!, str(b.subject));
  if (res.status === "failed") badRequest(`${CHANNEL_LABEL[channel]} did not send it: ${res.error ?? "unknown error"}`);
  return c.json({ ...(await threadPayload(c.env, conv.id)), sent: res.status });
});

/** Throw away the bot's draft. */
routes.post("/conversations/:id/discard-draft", async (c) => {
  const id = num(c.req.param("id"));
  await c.env.DB.prepare("UPDATE conversations SET draft_text = NULL WHERE id = ?").bind(id).run();
  return c.json(await threadPayload(c.env, id ?? 0));
});

routes.post("/conversations/:id/resume", async (c) => {
  const id = num(c.req.param("id"));
  await c.env.DB.prepare(
    "UPDATE conversations SET bot_paused = 0, paused_at = NULL, needs_reply = 0, handoff_reason = NULL WHERE id = ?",
  ).bind(id).run();
  return c.json(await threadPayload(c.env, id ?? 0));
});

routes.post("/conversations/:id/pause", async (c) => {
  const id = num(c.req.param("id"));
  await c.env.DB.prepare("UPDATE conversations SET bot_paused = 1, paused_at = ? WHERE id = ? AND bot_paused = 0")
    .bind(nowIso(), id).run();
  return c.json(await threadPayload(c.env, id ?? 0));
});

routes.post("/conversations/:id/done", async (c) => {
  const id = num(c.req.param("id"));
  await c.env.DB.prepare("UPDATE conversations SET needs_reply = 0 WHERE id = ?").bind(id).run();
  return c.json(await threadPayload(c.env, id ?? 0));
});

/** Bot resumes by itself 24 h after a handoff. */
export async function cron(env: Env, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - DAY_MS).toISOString();
  await env.DB.prepare(
    "UPDATE conversations SET bot_paused = 0, paused_at = NULL, handoff_reason = NULL WHERE bot_paused = 1 AND paused_at IS NOT NULL AND paused_at <= ?",
  ).bind(cutoff).run();
}
