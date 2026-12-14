import type { Env } from "../env";
import { getSecret, getSetting } from "../lib/settings";

/**
 * OpenAI adapter. Owned by the chatbot module. When no API key is saved, `mock` is true and chat()
 * returns a canned reply so the rest of the app still works. The chatbot module has its own smarter
 * mock (see lib/chatbot-mock.ts) for the JSON bot turn.
 */
export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }
export interface ChatResult { text: string; mock: boolean }

export async function openaiConfigured(env: Env): Promise<boolean> {
  return !!(await getSecret(env, "openai_api_key"));
}

export async function chat(env: Env, messages: ChatMessage[], opts: { json?: boolean; maxTokens?: number } = {}): Promise<ChatResult> {
  const key = await getSecret(env, "openai_api_key");
  if (!key) {
    return { text: "(Test mode: no OpenAI key yet.) Thanks for your message! The dentist will get back to you soon.", mock: true };
  }
  const model = (await getSetting(env, "openai_model")) || "gpt-4.1-mini";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.3,
        max_tokens: opts.maxTokens ?? 500,
        ...(opts.json ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    if (!res.ok) throw new Error(`OpenAI error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as { choices: { message: { content: string } }[] };
    return { text: data.choices[0]?.message?.content ?? "", mock: false };
  } finally {
    clearTimeout(timer);
  }
}

/** Wizard "Test" button: one tiny request with the given (unsaved or saved) key. */
export async function testOpenAI(key: string, model: string): Promise<{ ok: boolean; message: string }> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with the word OK." }], max_tokens: 5 }),
  });
  if (res.ok) return { ok: true, message: `Key works with ${model}.` };
  const body = await res.text();
  return { ok: false, message: `OpenAI said ${res.status}: ${body.slice(0, 200)}` };
}
