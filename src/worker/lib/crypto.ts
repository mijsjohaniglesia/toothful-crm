import type { Env } from "../env";

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function unb64(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

export function randomToken(bytes = 32): string {
  return b64(crypto.getRandomValues(new Uint8Array(bytes))).replace(/[+/=]/g, (c) => (c === "+" ? "-" : c === "/" ? "_" : ""));
}

export async function sha256(text: string): Promise<string> {
  return b64(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

// ---- Passwords: PBKDF2-SHA256 (Workers cap iterations at 100k) ----
const PBKDF2_ITER = 100_000;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITER);
  return `pbkdf2$${PBKDF2_ITER}$${b64(salt)}$${b64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, iter, salt, hash] = stored.split("$");
  if (algo !== "pbkdf2") return false;
  const got = b64(await pbkdf2(password, unb64(salt), Number(iter)));
  if (got.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

// ---- Secret encryption: AES-GCM ----
let cachedKey: { raw: string; key: CryptoKey } | null = null;

/**
 * The AES key comes from the APP_ENCRYPTION_KEY Worker secret. When that secret is not set (fresh
 * Deploy-button install), a random key is generated once and kept in settings under `_bootstrap_key`.
 * That fallback still keeps keys out of plain sight in exports, but SETUP.md tells the installer to set
 * the real secret.
 */
async function getKey(env: Env): Promise<CryptoKey> {
  let raw = env.APP_ENCRYPTION_KEY;
  if (!raw) {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = '_bootstrap_key'").first<{ value: string }>();
    if (row) raw = JSON.parse(row.value) as string;
    else {
      raw = b64(crypto.getRandomValues(new Uint8Array(32)));
      await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value, is_secret) VALUES ('_bootstrap_key', ?, 1)")
        .bind(JSON.stringify(raw)).run();
      const again = await env.DB.prepare("SELECT value FROM settings WHERE key = '_bootstrap_key'").first<{ value: string }>();
      raw = JSON.parse(again!.value) as string;
    }
  }
  if (cachedKey?.raw === raw) return cachedKey.key;
  const material = await crypto.subtle.digest("SHA-256", enc.encode(raw));
  const key = await crypto.subtle.importKey("raw", material, "AES-GCM", false, ["encrypt", "decrypt"]);
  cachedKey = { raw, key };
  return key;
}

export async function encryptSecret(env: Env, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await getKey(env), enc.encode(plain));
  return `v1:${b64(iv)}:${b64(ct)}`;
}

export async function decryptSecret(env: Env, stored: string): Promise<string> {
  const [v, iv, ct] = stored.split(":");
  if (v !== "v1") throw new Error("Unknown secret format");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await getKey(env), unb64(ct));
  return dec.decode(pt);
}

/** "sk-abc...wxyz" style mask for showing a saved key. */
/** Shown in Settings so the dentist knows a key is saved. Only the last 4 characters, never more. */
export function maskSecret(s: string): string {
  if (s.length < 16) return "••••••••";
  return `••••••••${s.slice(-4)}`;
}
