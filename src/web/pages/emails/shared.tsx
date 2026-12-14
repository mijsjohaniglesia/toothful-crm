import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { Alert, Button, Field, Input, useToast } from "../../ui";

export const LABELS: Record<string, string> = {
  appointment_reminder: "Appointment reminder",
  appointment_reminder_2h: "Second reminder (2 hours)",
  recall: "Recall reminder",
  recall_followup: "Recall, second note",
  post_treatment: "After-visit check-in",
  no_show: "Missed visit",
  lead_followup: "New inquiry follow-up",
  birthday: "Birthday greeting",
  promo: "Promo or newsletter",
  low_stock_digest: "Low stock alert",
  handoff_alert: "Chat handoff alert",
};

/** Icon per email type (names from ui/icons). */
export const AUTOMATION_ICONS: Record<string, string> = {
  appointment_reminder: "clock",
  appointment_reminder_2h: "clock",
  recall: "recall",
  recall_followup: "recall",
  post_treatment: "check",
  no_show: "alert",
  lead_followup: "leads",
  birthday: "user",
  promo: "send",
  low_stock_digest: "inventory",
  handoff_alert: "chatbot",
};

export function labelOf(automation: string): string {
  if (automation.startsWith("test:")) return `Test: ${LABELS[automation.slice(5)] ?? automation.slice(5)}`;
  return LABELS[automation] ?? automation;
}

export const FIELDS = ["first_name", "patient_name", "date", "time", "clinic_name", "clinic_phone", "clinic_address"];
const FIELD_HELP: Record<string, string> = {
  first_name: "First name", patient_name: "Full name", date: "Date", time: "Time",
  clinic_name: "Clinic name", clinic_phone: "Clinic phone", clinic_address: "Clinic address",
};

export interface Summary { mode: "mock" | "live"; from: string; last7: Record<string, number> }

/** Subject + body editor with field buttons, live preview (sample patient) and "Send test to me". */
export function TemplateEditor({ automation, subject, body, onChange }: {
  automation: string; subject: string; body: string; onChange: (v: { subject: string; body: string }) => void;
}) {
  const toast = useToast();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState<{ subject: string; text: string; unknown: string[] } | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ tone: "ok" | "info" | "error"; text: string } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      api.post<{ subject: string; text: string; unknown: string[] }>("/emails/preview", { automation, subject, body })
        .then(setPreview).catch(() => setPreview(null));
    }, 250);
    return () => clearTimeout(t);
  }, [automation, subject, body]);

  const insert = (f: string) => {
    const el = bodyRef.current;
    const tag = `{{${f}}}`;
    if (!el) return onChange({ subject, body: body + tag });
    const s = el.selectionStart ?? body.length;
    const e = el.selectionEnd ?? body.length;
    onChange({ subject, body: body.slice(0, s) + tag + body.slice(e) });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + tag.length, s + tag.length); });
  };

  const sendTest = async () => {
    setTesting(true);
    setTestMsg(null);
    try {
      const r = await api.post<{ status: string; message: string }>("/emails/test", { automation, subject, body });
      setTestMsg({ tone: r.status === "sent" ? "ok" : r.status === "mocked" ? "info" : "error", text: r.message });
      toast(r.status === "failed" ? "Test failed" : "Test done");
    } catch (e) {
      setTestMsg({ tone: "error", text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="grid-2" style={{ alignItems: "start" }}>
      <div className="stack">
        <Field label="Subject">
          <Input value={subject} onChange={(e) => onChange({ subject: e.target.value, body })} maxLength={200} />
        </Field>
        <Field label="Email text">
          <textarea ref={bodyRef} className="textarea" value={body} rows={14} onChange={(e) => onChange({ subject, body: e.target.value })} />
        </Field>
        <div>
          <div className="muted small" style={{ marginBottom: 6 }}>Add field at the cursor:</div>
          <div className="row wrap" style={{ gap: 6 }}>
            {FIELDS.map((f) => (
              <Button key={f} type="button" size="sm" onClick={() => insert(f)} title={`{{${f}}}`}>{FIELD_HELP[f]}</Button>
            ))}
          </div>
        </div>
        <div className="muted small">Each email gets an unsubscribe link at the bottom.</div>
      </div>
      <div className="stack">
        <div className="row between" style={{ flexWrap: "wrap" }}>
          <h3>Preview</h3>
          <Button type="button" size="sm" busy={testing} onClick={sendTest}>Send test to me</Button>
        </div>
        {testMsg && <Alert tone={testMsg.tone}>{testMsg.text}</Alert>}
        {preview?.unknown.length ? (
          <Alert tone="warn">Unknown field: {preview.unknown.map((u) => `{{${u}}}`).join(", ")}. Check the spelling.</Alert>
        ) : null}
        <div style={{ borderRadius: 12, background: "var(--surface-2)", padding: 14, minWidth: 0 }}>
          <div className="muted small">To: Maria Santos (sample)</div>
          <div style={{ fontWeight: 650, margin: "6px 0 12px" }}>{preview?.subject || "—"}</div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 15, lineHeight: 1.55, background: "var(--surface)", color: "var(--text)", padding: 14, borderRadius: 10 }}>
            {preview?.text ?? "…"}
          </div>
        </div>
      </div>
    </div>
  );
}
