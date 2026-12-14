import type { Env } from "../env";
import { decryptSecret, encryptSecret, maskSecret } from "./crypto";

/** Secret setting keys. Stored encrypted; the API only ever returns a mask. */
export const SECRET_KEYS = [
  "openai_api_key", "meta_page_token", "meta_app_secret", "resend_api_key",
  "resend_webhook_secret", "movider_api_key", "movider_api_secret",
] as const;
export type SecretKey = (typeof SECRET_KEYS)[number];

export interface DayHours { open: string; close: string; closed: boolean }
export interface ClinicHours {
  mon: DayHours; tue: DayHours; wed: DayHours; thu: DayHours; fri: DayHours; sat: DayHours; sun: DayHours;
  lunch: { start: string; end: string } | null;
}

const DEFAULT_HOURS: ClinicHours = {
  mon: { open: "09:00", close: "17:00", closed: false },
  tue: { open: "09:00", close: "17:00", closed: false },
  wed: { open: "09:00", close: "17:00", closed: false },
  thu: { open: "09:00", close: "17:00", closed: false },
  fri: { open: "09:00", close: "17:00", closed: false },
  sat: { open: "09:00", close: "12:00", closed: false },
  sun: { open: "09:00", close: "12:00", closed: true },
  lunch: { start: "12:00", end: "13:00" },
};

/** Plain (non-secret) settings and their defaults. Every module reads settings through getSetting. */
export interface SettingsShape {
  setup_complete: boolean;
  clinic_name: string;
  clinic_address: string;
  clinic_phone: string;
  clinic_email: string;
  clinic_map_url: string;
  timezone: string;
  hours: ClinicHours;
  appointment_default_min: number;
  openai_model: string;
  meta_page_id: string;
  meta_verify_token: string;
  email_from: string;
  email_reply_to: string;
  /** Where the dentist gets alerts (handoff, low stock). Defaults to the login email. */
  alert_email: string;
  bot_prompt: string;
  bot_faq: string;
  /** Movider sender name or number. Empty = Movider default sender. */
  sms_from: string;
  /** Random token in the SMS webhook URL (Movider has no signature). Created on first Settings read. */
  sms_webhook_token: string;
  /** Address patients reply to (a Resend receiving address). Used as reply-to on inbox emails. */
  email_inbound_address: string;
  /** Per-channel bot behaviour. auto = bot replies, draft = bot writes a reply you approve, off = no bot. */
  bot_channels: BotChannels;
}

export type BotMode = "auto" | "draft" | "off";
export type Channel = "messenger" | "sms" | "email";
export type BotChannels = Record<Channel, { mode: BotMode; note: string }>;
export const DEFAULT_BOT_CHANNELS: BotChannels = {
  messenger: { mode: "auto", note: "" },
  sms: { mode: "auto", note: "" },
  email: { mode: "draft", note: "" },
};

export const DEFAULTS: SettingsShape = {
  setup_complete: false,
  clinic_name: "",
  clinic_address: "",
  clinic_phone: "",
  clinic_email: "",
  clinic_map_url: "",
  timezone: "Asia/Manila",
  hours: DEFAULT_HOURS,
  appointment_default_min: 30,
  openai_model: "gpt-4.1-mini",
  meta_page_id: "",
  meta_verify_token: "",
  email_from: "",
  email_reply_to: "",
  alert_email: "",
  bot_prompt: "",
  bot_faq: "",
  sms_from: "",
  sms_webhook_token: "",
  email_inbound_address: "",
  bot_channels: DEFAULT_BOT_CHANNELS,
};

export type SettingKey = keyof SettingsShape;

export async function getSetting<K extends SettingKey>(env: Env, key: K): Promise<SettingsShape[K]> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ? AND is_secret = 0").bind(key).first<{ value: string }>();
  return (row ? JSON.parse(row.value) : DEFAULTS[key]) as SettingsShape[K];
}

export async function getSettings(env: Env): Promise<SettingsShape> {
  const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE is_secret = 0").all<{ key: string; value: string }>();
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const r of rows.results) if (r.key in DEFAULTS) out[r.key] = JSON.parse(r.value);
  return out as unknown as SettingsShape;
}

export async function setSetting<K extends SettingKey>(env: Env, key: K, value: SettingsShape[K]): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO settings (key, value, is_secret, updated_at) VALUES (?, ?, 0, strftime('%Y-%m-%dT%H:%M:%fZ','now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  ).bind(key, JSON.stringify(value)).run();
}

export async function getSecret(env: Env, key: SecretKey): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ? AND is_secret = 1").bind(key).first<{ value: string }>();
  if (!row) return null;
  return decryptSecret(env, JSON.parse(row.value) as string);
}

/** Save a secret. Empty string deletes it. */
export async function setSecret(env: Env, key: SecretKey, plain: string): Promise<void> {
  if (!plain) {
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
    return;
  }
  const stored = await encryptSecret(env, plain);
  await env.DB.prepare(
    "INSERT INTO settings (key, value, is_secret, updated_at) VALUES (?, ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, is_secret = 1, updated_at = excluded.updated_at",
  ).bind(key, JSON.stringify(stored)).run();
}

/** { openai_api_key: "••••••••wxyz" | null, ... } for the Settings page. */
export async function secretMasks(env: Env): Promise<Record<SecretKey, string | null>> {
  const out = {} as Record<SecretKey, string | null>;
  for (const k of SECRET_KEYS) {
    const v = await getSecret(env, k).catch(() => null);
    out[k] = v ? maskSecret(v) : null;
  }
  return out;
}
