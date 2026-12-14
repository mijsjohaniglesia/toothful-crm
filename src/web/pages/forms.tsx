/** Settings forms shared by the setup wizard and the Settings page. */
import { useEffect, useState } from "react";
import { api } from "../api";
import { Alert, Button, Field, Input, Select, Switch, Textarea, useToast } from "../ui";

export interface DayHours { open: string; close: string; closed: boolean }
export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export interface ClinicHours extends Record<DayKey, DayHours> { lunch: { start: string; end: string } | null }
export interface SettingsData {
  settings: {
    clinic_name: string; clinic_address: string; clinic_phone: string; clinic_email: string; clinic_map_url: string;
    timezone: string; hours: ClinicHours; appointment_default_min: number; openai_model: string;
    meta_page_id: string; meta_verify_token: string; email_from: string; email_reply_to: string; alert_email: string;
    bot_prompt: string; bot_faq: string; setup_complete: boolean;
    sms_from: string; email_inbound_address: string;
  };
  secrets: {
    openai_api_key: string | null; meta_page_token: string | null; meta_app_secret: string | null; resend_api_key: string | null;
    resend_webhook_secret: string | null; movider_api_key: string | null; movider_api_secret: string | null;
  };
  webhookUrl: string;
  smsWebhookUrl: string;
  emailWebhookUrl: string;
}

export function useSettings() {
  const [data, setData] = useState<SettingsData | null>(null);
  const reload = () => api.get<SettingsData>("/settings").then(setData);
  useEffect(() => { reload(); }, []);
  return { data, reload };
}

const DAYS: [DayKey, string][] = [["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"]];

export function ClinicForm({ data, onSaved, saveLabel = "Save" }: { data: SettingsData; onSaved: () => void; saveLabel?: string }) {
  const s = data.settings;
  const [f, setF] = useState({
    clinic_name: s.clinic_name, clinic_address: s.clinic_address, clinic_phone: s.clinic_phone,
    clinic_email: s.clinic_email, clinic_map_url: s.clinic_map_url, timezone: s.timezone, alert_email: s.alert_email,
  });
  const [hours, setHours] = useState<ClinicHours>(s.hours);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    if (!f.clinic_name.trim()) { setError("Enter the clinic name."); return; }
    setBusy(true); setError(null);
    try {
      await api.put("/settings", { ...f, hours });
      toast("Saved");
      onSaved();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      {error && <Alert tone="error">{error}</Alert>}
      <div className="grid-2">
        <Field label="Clinic name"><Input value={f.clinic_name} onChange={set("clinic_name")} placeholder="Smile Dental Clinic" /></Field>
        <Field label="Clinic phone"><Input value={f.clinic_phone} onChange={set("clinic_phone")} placeholder="0917 123 4567" /></Field>
        <Field label="Clinic email"><Input value={f.clinic_email} onChange={set("clinic_email")} /></Field>
        <Field label="Send alerts to" hint="Handoff and low stock alerts go to this email."><Input value={f.alert_email} onChange={set("alert_email")} /></Field>
      </div>
      <Field label="Address"><Input value={f.clinic_address} onChange={set("clinic_address")} /></Field>
      <div className="grid-2">
        <Field label="Google Maps link (optional)"><Input value={f.clinic_map_url} onChange={set("clinic_map_url")} /></Field>
        <Field label="Timezone">
          <Select value={f.timezone} onChange={set("timezone")} options={[{ value: "Asia/Manila", label: "Asia/Manila (Philippines)" }]} />
        </Field>
      </div>
      <h3 style={{ marginTop: 8 }}>Clinic hours</h3>
      <div className="stack" style={{ gap: 0 }}>
        {DAYS.map(([k, label]) => (
          <HoursRow
            key={k}
            label={label}
            on={!hours[k].closed}
            onToggle={(v) => setHours({ ...hours, [k]: { ...hours[k], closed: !v } })}
            offText="Closed"
            from={hours[k].open}
            to={hours[k].close}
            onFrom={(v) => setHours({ ...hours, [k]: { ...hours[k], open: v } })}
            onTo={(v) => setHours({ ...hours, [k]: { ...hours[k], close: v } })}
          />
        ))}
        <HoursRow
          label="Lunch break"
          on={!!hours.lunch}
          onToggle={(v) => setHours({ ...hours, lunch: v ? { start: "12:00", end: "13:00" } : null })}
          offText="None"
          from={hours.lunch?.start ?? ""}
          to={hours.lunch?.end ?? ""}
          onFrom={(v) => hours.lunch && setHours({ ...hours, lunch: { ...hours.lunch, start: v } })}
          onTo={(v) => hours.lunch && setHours({ ...hours, lunch: { ...hours.lunch, end: v } })}
          last
        />
      </div>
      <div><Button variant="primary" busy={busy} onClick={save}>{saveLabel}</Button></div>
    </div>
  );
}

/** One day of clinic hours: name + open switch, then from/to times. Wraps to two lines on a phone. */
function HoursRow({ label, on, onToggle, offText, from, to, onFrom, onTo, last }: {
  label: string; on: boolean; onToggle: (v: boolean) => void; offText: string;
  from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void; last?: boolean;
}) {
  return (
    <div style={{
      display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 16px", padding: "10px 0",
      borderBottom: last ? "none" : "1px solid var(--line)",
    }}>
      <div style={{ flex: "1 1 180px", maxWidth: 260 }}>
        <Switch label={label} checked={on} onChange={onToggle} />
      </div>
      <div className="row" style={{ flex: "1 1 240px", gap: 8, minHeight: 42 }}>
        {on ? (
          <>
            <Input type="time" aria-label={`${label}: from`} style={{ flex: "1 1 0", width: "auto" }} value={from} onChange={(e) => onFrom(e.target.value)} />
            <span className="muted" aria-hidden="true">–</span>
            <Input type="time" aria-label={`${label}: to`} style={{ flex: "1 1 0", width: "auto" }} value={to} onChange={(e) => onTo(e.target.value)} />
          </>
        ) : <span className="muted">{offText}</span>}
      </div>
    </div>
  );
}

function Result({ r }: { r: { ok: boolean; message: string } | null }) {
  if (!r) return null;
  return <Alert tone={r.ok ? "ok" : "error"}>{r.message}</Alert>;
}

async function saveSecret(key: string, value: string) {
  await api.put("/settings/secret", { key, value });
}

export function OpenAIForm({ data, onSaved }: { data: SettingsData; onSaved: () => void }) {
  const [key, setKey] = useState("");
  const [model, setModel] = useState(data.settings.openai_model);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setResult(null);
    try {
      if (key) await saveSecret("openai_api_key", key);
      await api.put("/settings", { openai_model: model });
      setResult(await api.post("/settings/test", { service: "openai" }));
      setKey("");
      onSaved();
    } catch (e) { setResult({ ok: false, message: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <p className="muted">Use an API key from platform.openai.com. A ChatGPT Plus plan does not work. The clinic pays per message. Set a monthly limit in OpenAI.</p>
      <Field label="OpenAI API key" hint={data.secrets.openai_api_key ? `Saved: ${data.secrets.openai_api_key}. Paste a new key to replace it.` : "Not saved. Without a key, the chatbot is in test mode."}>
        <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-..." />
      </Field>
      <Field label="Model"><Input value={model} onChange={(e) => setModel(e.target.value)} /></Field>
      <Result r={result} />
      <div className="row"><Button variant="primary" busy={busy} onClick={run}>Save and test</Button></div>
    </div>
  );
}

export function MetaForm({ data, onSaved }: { data: SettingsData; onSaved: () => void }) {
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setResult(null);
    try {
      if (token) await saveSecret("meta_page_token", token);
      if (secret) await saveSecret("meta_app_secret", secret);
      setResult(await api.post("/settings/test", { service: "meta" }));
      setToken(""); setSecret("");
      onSaved();
    } catch (e) { setResult({ ok: false, message: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <p className="muted">Get these from the clinic's Meta app for its Facebook Page. Save both. Without the app secret, the app refuses all messages from Facebook. <a href="https://github.com/mijsjohaniglesia/toothful-crm/blob/main/SETUP.md" target="_blank" rel="noreferrer">Setup guide</a></p>
      <Field label="Page access token" hint={data.secrets.meta_page_token ? `Saved: ${data.secrets.meta_page_token}` : "Not saved yet."}>
        <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
      </Field>
      <Field label="App secret" hint={data.secrets.meta_app_secret ? `Saved: ${data.secrets.meta_app_secret}` : "Not saved yet."}>
        <Input type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
      </Field>
      <div className="card" style={{ background: "var(--surface-2)", boxShadow: "none" }}>
        <div className="stack" style={{ gap: 8 }}>
          <strong>Paste these two into Meta (Messenger → Webhooks)</strong>
          <div className="small muted">Callback URL</div>
          <div className="code">{data.webhookUrl}</div>
          <div className="small muted">Verify token</div>
          <div className="code">{data.settings.meta_verify_token}</div>
          <div className="small muted">Subscribe the Page to: messages, messaging_postbacks</div>
        </div>
      </div>
      <Result r={result} />
      <div className="row"><Button variant="primary" busy={busy} onClick={run}>Save and test</Button></div>
    </div>
  );
}

export function EmailForm({ data, onSaved }: { data: SettingsData; onSaved: () => void }) {
  const [key, setKey] = useState("");
  const [from, setFrom] = useState(data.settings.email_from);
  const [replyTo, setReplyTo] = useState(data.settings.email_reply_to);
  const [inbound, setInbound] = useState(data.settings.email_inbound_address);
  const [whSecret, setWhSecret] = useState("");
  const [to, setTo] = useState(data.settings.alert_email);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setResult(null);
    try {
      if (key) await saveSecret("resend_api_key", key);
      if (whSecret) await saveSecret("resend_webhook_secret", whSecret);
      await api.put("/settings", { email_from: from, email_reply_to: replyTo, email_inbound_address: inbound.trim() });
      setResult(await api.post("/settings/test", { service: "email", to }));
      setKey(""); setWhSecret("");
      onSaved();
    } catch (e) { setResult({ ok: false, message: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <p className="muted">Emails go through Resend (resend.com). Verify the clinic domain in Resend first. Without a key, emails go to the log only.</p>
      <Field label="Resend API key" hint={data.secrets.resend_api_key ? `Saved: ${data.secrets.resend_api_key}` : "Not saved yet."}>
        <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="re_..." />
      </Field>
      <div className="grid-2">
        <Field label="Send from" hint='Example: Smile Dental <hello@smiledental.ph>'><Input value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Reply-to (optional)"><Input value={replyTo} onChange={(e) => setReplyTo(e.target.value)} /></Field>
      </div>
      <h3 style={{ marginTop: 8 }}>Patient replies (optional)</h3>
      <p className="muted small">
        Turn on Receiving in Resend (Emails → Receiving). Use its free address (inbox@xxxx.resend.app) or a clinic
        subdomain (reply.smiledental.ph). Patient replies then come back to the same Inbox thread.
      </p>
      <div className="grid-2">
        <Field label="Receiving address" hint="Example: inbox@reply.smiledental.ph"><Input value={inbound} onChange={(e) => setInbound(e.target.value)} /></Field>
        <Field label="Webhook signing secret" hint={data.secrets.resend_webhook_secret ? `Saved: ${data.secrets.resend_webhook_secret}` : "Needed for patient replies. From the Resend webhook page (whsec_...)."}>
          <Input type="password" autoComplete="off" value={whSecret} onChange={(e) => setWhSecret(e.target.value)} placeholder="whsec_..." />
        </Field>
      </div>
      <div className="card" style={{ background: "var(--surface-2)", boxShadow: "none" }}>
        <div className="stack" style={{ gap: 8 }}>
          <strong>In Resend → Webhooks → Add webhook</strong>
          <div className="small muted">Endpoint URL</div>
          <div className="code">{data.emailWebhookUrl}</div>
          <div className="small muted">Event: email.received</div>
        </div>
      </div>
      <Field label="Send test email to"><Input value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      <Result r={result} />
      <div className="row"><Button variant="primary" busy={busy} onClick={run}>Save and send test</Button></div>
    </div>
  );
}

export function SmsForm({ data, onSaved }: { data: SettingsData; onSaved: () => void }) {
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [from, setFrom] = useState(data.settings.sms_from);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setResult(null);
    try {
      if (key) await saveSecret("movider_api_key", key);
      if (secret) await saveSecret("movider_api_secret", secret);
      await api.put("/settings", { sms_from: from.trim() });
      setResult(await api.post("/settings/test", { service: "sms" }));
      setKey(""); setSecret("");
      onSaved();
    } catch (e) { setResult({ ok: false, message: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <p className="muted">
        SMS goes through Movider (movider.co). The clinic pays per text. Without a key, texts stay in the Inbox and do not go out.
      </p>
      <div className="grid-2">
        <Field label="Movider API key" hint={data.secrets.movider_api_key ? `Saved: ${data.secrets.movider_api_key}` : "Not saved yet."}>
          <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        <Field label="Movider API secret" hint={data.secrets.movider_api_secret ? `Saved: ${data.secrets.movider_api_secret}` : "Not saved yet."}>
          <Input type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
      </div>
      <Field label="Sender name (optional)" hint="Approved sender name or number in Movider. Leave empty for the default.">
        <Input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="SmileDntl" />
      </Field>
      <div className="card" style={{ background: "var(--surface-2)", boxShadow: "none" }}>
        <div className="stack" style={{ gap: 8 }}>
          <strong>Patient replies: paste this in Movider as the inbound (two-way) callback URL</strong>
          <div className="code">{data.smsWebhookUrl}</div>
          <div className="small muted">Patient replies need a two-way number from Movider. Keep this link private.</div>
        </div>
      </div>
      <Result r={result} />
      <div className="row"><Button variant="primary" busy={busy} onClick={run}>Save and test</Button></div>
    </div>
  );
}

export function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const run = async () => {
    try {
      await api.post("/auth/password", { current, next });
      setResult({ ok: true, message: "Password changed." });
      setCurrent(""); setNext("");
    } catch (e) { setResult({ ok: false, message: (e as Error).message }); }
  };
  return (
    <div className="stack" style={{ maxWidth: 420 }}>
      <Field label="Current password"><Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
      <Field label="New password" hint="At least 8 characters."><Input type="password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
      <Result r={result} />
      <div><Button onClick={run}>Change password</Button></div>
    </div>
  );
}

export { Textarea };
