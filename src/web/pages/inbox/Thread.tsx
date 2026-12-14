import { useEffect, useRef } from "react";
import { fmtDateTime } from "../../format";
import "./chat.css";

/** Shared chat pieces for the inbox and the chatbot test box. Session E. */
export interface Msg { id: number; sender: "patient" | "bot" | "dentist"; text: string; sent_at: string; subject?: string | null; status?: string | null }

export type Channel = "messenger" | "sms" | "email";
export const CHANNEL_LABEL: Record<Channel, string> = { messenger: "Messenger", sms: "SMS", email: "Email" };

export interface Conversation {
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
  lead_name?: string | null;
  lead_mobile?: string | null;
  lead_concern?: string | null;
  lead_stage?: string | null;
  patient_first_name?: string | null;
  patient_last_name?: string | null;
  is_test: boolean;
  channel: Channel;
  address: string | null;
  draft_text: string | null;
}

export interface ThreadData {
  conversation: Conversation;
  messages: Msg[];
  window: { open: boolean; closes_at: string | null };
  reply_subject: string | null;
}

/** 639171234567 → 0917 123 4567 for display. */
export function showAddress(c: Pick<Conversation, "channel" | "address">): string | null {
  if (!c.address) return null;
  if (c.channel === "sms" && /^639\d{9}$/.test(c.address)) {
    const l = `0${c.address.slice(2)}`;
    return `${l.slice(0, 4)} ${l.slice(4, 7)} ${l.slice(7)}`;
  }
  return c.address;
}

export const HANDOFF_LABEL: Record<string, string> = {
  asked_for_person: "Asked for a person",
  pain_or_emergency: "Pain or emergency",
  cannot_answer: "Bot could not answer",
  bot_error: "Bot error",
};

export function convTitle(c: Pick<Conversation, "lead_name" | "display_name" | "patient_first_name" | "patient_last_name" | "is_test" | "id" | "channel" | "address">): string {
  if (c.patient_first_name) return `${c.patient_first_name} ${c.patient_last_name ?? ""}`.trim();
  if (c.lead_name || (c.display_name && !c.is_test)) return (c.lead_name || c.display_name)!;
  if (c.is_test) return `Test chat #${c.id}`;
  return showAddress(c) ?? "Messenger user";
}

const WHO = { patient: "Patient", bot: "Bot", dentist: "You" } as const;

export function MessageList({ messages, emptyText = "No messages yet." }: { messages: Msg[]; emptyText?: string }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length]);
  return (
    <div className="tf-messages">
      {messages.length === 0 && <div className="muted small" style={{ margin: "auto" }}>{emptyText}</div>}
      {messages.map((m) => (
        <div key={m.id} className={`tf-msg ${m.sender}`}>
          <div className="tf-bubble">
            {m.subject ? <div style={{ fontWeight: 600, marginBottom: 4 }}>{m.subject}</div> : null}
            {m.text}
          </div>
          <div className="tf-who">{WHO[m.sender]} · {fmtDateTime(m.sent_at)}{m.status === "mocked" ? " · not sent (test mode)" : ""}</div>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}
