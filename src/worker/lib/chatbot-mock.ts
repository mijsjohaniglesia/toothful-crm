import type { HandoffReason, KnownLead } from "./chatbot-prompt";

/**
 * Test-mode bot used when no OpenAI key is saved. Simple keyword rules so the full flow (lead capture
 * and handoff) can be checked without a key. Session E.
 */
export interface BotTurn {
  reply: string;
  name: string | null;
  mobile: string | null;
  concern: string | null;
  handoff: boolean;
  handoff_reason: HandoffReason | null;
}

const MOBILE_RE = /(\+?63|0)[\s-]?9\d{2}[\s-]?\d{3}[\s-]?\d{4}/;

const PERSON_RE = /\b(person|human|real person|staff|secretary|doctor|doc|dentist|dra?\.?|talk to|speak to|kausap|tao)\b/i;
const PAIN_RE = /\b(pain|painful|hurts?|ache|toothache|swell|swollen|bleed|bleeding|emergency|broken|accident|masakit|sakit|maga|namamaga|dugo|nabasag|urgent)\b/i;

const CONCERNS: [RegExp, string][] = [
  [/\b(clean|cleaning|prophylaxis|linis)\b/i, "Cleaning"],
  [/\b(brace|braces)\b/i, "Braces"],
  [/\b(extract|extraction|bunot|pull)\b/i, "Tooth extraction"],
  [/\b(pasta|filling|cavity|cavities|sira)\b/i, "Filling / cavity"],
  [/\b(root canal)\b/i, "Root canal"],
  [/\b(denture|pustiso)\b/i, "Dentures"],
  [/\b(whiten|whitening)\b/i, "Whitening"],
  [/\b(crown|jacket)\b/i, "Crown"],
  [/\b(check.?up|consult|consultation)\b/i, "Check-up"],
  [/\b(toothache|pain|masakit|sakit)\b/i, "Toothache"],
];

const NAME_RES = [
  /\bmy name is\s+([a-z][a-z .'-]{1,40})/i,
  /\bname[:\s]+([a-z][a-z .'-]{1,40})/i,
  /\bi am\s+([a-z][a-z .'-]{1,40})/i,
  /\bi'?m\s+([a-z][a-z .'-]{1,40})/i,
  /\bako si\s+([a-z][a-z .'-]{1,40})/i,
  /\bthis is\s+([a-z][a-z .'-]{1,40})/i,
];

function cleanName(raw: string): string | null {
  // Stop at the first word that is clearly not part of a name.
  const stop = /\b(and|po|from|my|mobile|number|cp|i|ask|asking|looking|interested|here|na|at|with|in|a|an|so|very|also|not|having|going|just|new|good|fine|okay|ok|sorry|the)\b/i;
  const cut = raw.split(stop)[0].replace(/[.,!?]+$/, "").trim();
  const words = cut.split(/\s+/).filter(Boolean).slice(0, 4);
  if (!words.length || words.join(" ").length < 2) return null;
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

export function mockBotTurn(history: string[], known: KnownLead, latest: string): BotTurn {
  const all = [...history, latest];
  let name = known.name;
  let mobile = known.mobile;
  let concern = known.concern;
  for (const t of all) {
    if (!mobile) mobile = t.match(MOBILE_RE)?.[0] ?? null;
    if (!name) for (const re of NAME_RES) {
      const m = t.match(re);
      if (m) { name = cleanName(m[1]); if (name) break; }
    }
    if (!concern) for (const [re, label] of CONCERNS) if (re.test(t)) { concern = label; break; }
  }

  const base = { name, mobile, concern };
  if (PAIN_RE.test(latest)) return { ...base, reply: "", handoff: true, handoff_reason: "pain_or_emergency" };
  if (PERSON_RE.test(latest)) return { ...base, reply: "", handoff: true, handoff_reason: "asked_for_person" };

  let reply: string;
  if (!concern) reply = "Hi! Thanks for messaging us. What can we help you with? (cleaning, braces, pasta, bunot, check-up…)";
  else if (!name) reply = `Got it, ${concern.toLowerCase()}. May I have your full name?`;
  else if (!mobile) reply = `Thanks, ${name.split(" ")[0]}! What is your mobile number?`;
  else reply = `Thank you, ${name.split(" ")[0]}! The dentist will message you soon to confirm a schedule.`;
  return { ...base, reply: `(Test mode) ${reply}`, handoff: false, handoff_reason: null };
}
