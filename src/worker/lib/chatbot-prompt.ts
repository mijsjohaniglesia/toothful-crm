import type { ClinicHours, SettingsShape } from "./settings";

/** Default bot prompt and FAQ, plus the system message the bot runs with. Session E. */

export const DEFAULT_BOT_PROMPT = `You are the friendly chat assistant of a small dental clinic in the Philippines, answering patient messages on Facebook Messenger, SMS or email.

How to talk:
- Short, warm, plain English. 1 to 3 short sentences per reply.
- If the patient writes in Tagalog or Taglish, you may reply in simple Taglish.
- Use "po" when the patient uses it. No long paragraphs, no lists unless asked.

What you do:
- Answer basic questions: services, price ranges, clinic hours, location, HMO accepted, what to bring.
- Only use facts from the clinic details and the FAQ. Never invent prices, services or promos.
- Get the patient's name, mobile number and dental concern, one at a time, in a natural way.
- When you have all three, thank them and say the dentist will message them to confirm a schedule.

What you never do:
- Never book an appointment, never offer time slots, never ask for a preferred date or time.
- Never give a diagnosis or medicine advice.`;

export const DEFAULT_BOT_FAQ = `Services and price ranges (edit these to match your clinic):
- Check-up and consultation: ₱___
- Cleaning (oral prophylaxis): from ₱___
- Pasta / filling: from ₱___ per tooth
- Tooth extraction: from ₱___
- Root canal: from ₱___ per canal
- Braces: from ₱___ (downpayment ₱___)
- Dentures, crowns, whitening: price after check-up

HMO accepted: (list your HMOs here, or write "No HMO for now")

What to bring: valid ID, HMO card if any, list of current medicines, old x-rays if you have them.

Payment: cash, GCash (edit to match your clinic)

Walk-ins: (yes / by appointment only)`;

/** Labels for handoff reasons, shared with the UI. */
export const HANDOFF_REASONS = {
  asked_for_person: "Asked for a person",
  pain_or_emergency: "Pain or emergency",
  cannot_answer: "Bot could not answer",
  bot_error: "Bot error",
} as const;
export type HandoffReason = keyof typeof HANDOFF_REASONS;

const DAYS: [keyof Omit<ClinicHours, "lunch">, string][] = [
  ["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"],
];

function to12h(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, "0")} ${ap}` : `${h12} ${ap}`;
}

export function formatHours(hours: ClinicHours): string {
  const lines = DAYS.map(([k, label]) => {
    const d = hours[k];
    return `${label}: ${d.closed ? "Closed" : `${to12h(d.open)} to ${to12h(d.close)}`}`;
  });
  if (hours.lunch) lines.push(`Lunch break: ${to12h(hours.lunch.start)} to ${to12h(hours.lunch.end)}`);
  return lines.join("\n");
}

export interface KnownLead { name: string | null; mobile: string | null; concern: string | null }

export function buildSystemMessage(s: SettingsShape, known: KnownLead): string {
  const prompt = s.bot_prompt.trim() || DEFAULT_BOT_PROMPT;
  const faq = s.bot_faq.trim() || DEFAULT_BOT_FAQ;
  const details = [
    `Clinic name: ${s.clinic_name || "(not set)"}`,
    `Address: ${s.clinic_address || "(not set)"}`,
    s.clinic_map_url ? `Map link: ${s.clinic_map_url}` : null,
    `Phone: ${s.clinic_phone || "(not set)"}`,
    s.clinic_email ? `Email: ${s.clinic_email}` : null,
    `Hours (Philippine time):\n${formatHours(s.hours)}`,
  ].filter(Boolean).join("\n");
  return `${prompt}

## Clinic details
${details}

## FAQ
${faq}

## What we already know about this patient
Name: ${known.name ?? "(not yet)"}
Mobile: ${known.mobile ?? "(not yet)"}
Concern: ${known.concern ?? "(not yet)"}
Do not ask again for anything we already know.

## Hand off to the dentist (set "handoff": true) when:
- the patient asks for a person, the dentist, the doctor, staff or a human ("asked_for_person");
- the patient mentions pain, toothache, swelling, bleeding, a broken tooth, an accident or any emergency ("pain_or_emergency");
- you cannot answer from the clinic details and FAQ, or the FAQ shows a blank (___) for what they ask ("cannot_answer").
Do not hand off just to capture name or mobile, and do not hand off for "thank you" or greetings.

## Output
Reply ONLY with a JSON object, no other text:
{"reply": "<your message to the patient>", "name": <patient's full name or null>, "mobile": <PH mobile number or null>, "concern": <short dental concern in English, max 10 words, or null>, "handoff": <true|false>, "handoff_reason": <"asked_for_person"|"pain_or_emergency"|"cannot_answer"|null>}
Fill name, mobile and concern from the whole chat, including what the patient said earlier. Use null when unknown.`;
}

/** What the bot says when it hands off. Fixed text so the patient always gets the same clear promise. */
export function handoffText(reason: HandoffReason, phone: string): string {
  const call = phone ? ` You can also call us at ${phone}.` : "";
  switch (reason) {
    case "pain_or_emergency":
      return `Sorry you're in pain. I'm letting the dentist know now, and they will reply here soon.${call} If there is heavy bleeding, or swelling that makes it hard to breathe or swallow, please go to the nearest ER right away.`;
    case "asked_for_person":
      return `Sure! I'm passing you to the dentist. They will reply here soon.${call}`;
    default:
      return `Good question! I'll ask the dentist to answer you here soon.${call}`;
  }
}
