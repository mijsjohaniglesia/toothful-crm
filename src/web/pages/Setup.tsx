import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import type { AppState } from "../App";
import { Alert, Button, Card, Field, Input, Meter } from "../ui";
import { ClinicForm, EmailForm, MetaForm, OpenAIForm, SmsForm, useSettings } from "./forms";

const STEPS = ["Your login", "Clinic", "OpenAI", "Messenger", "SMS", "Email", "Go live"] as const;

/** First-run setup wizard. Step 1 creates the dentist account; the rest save settings. */
export default function Setup({ state, onChange }: { state: AppState; onChange: () => void }) {
  const [step, setStep] = useState(state.hasUser ? 1 : 0);
  return (
    <div className="wizard">
      <div className="brand" style={{ padding: "0 0 12px" }}>
        <img src="/icons/icon.svg" alt="" /> Toothful setup
      </div>
      <div className="steps hide-phone">
        {STEPS.map((s, i) => (
          <span key={s} className={`step-pill${i === step ? " on" : i < step ? " done" : ""}`}>{i + 1}. {s}</span>
        ))}
      </div>
      <div className="phone-only" style={{ marginBottom: 16 }}>
        <div className="row between" style={{ marginBottom: 8 }}>
          <strong>{STEPS[step]}</strong>
          <span className="muted small num">{step + 1} / {STEPS.length}</span>
        </div>
        <Meter value={step + 1} max={STEPS.length} />
      </div>
      {step === 0 ? <AccountStep onDone={() => { onChange(); setStep(1); }} /> : <AfterLogin step={step} setStep={setStep} onChange={onChange} />}
    </div>
  );
}

function AccountStep({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await api.post("/auth/register", f); onDone(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <Card title="Create the dentist login">
      <form className="stack" onSubmit={submit}>
        <p className="muted">This is the owner login. The dentist types the password. Add staff later in Settings.</p>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Dentist name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Dr. Ana Santos" required /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
        <Field label="Password" hint="At least 8 characters."><Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
        <div><Button variant="primary" busy={busy} type="submit">Create login</Button></div>
      </form>
    </Card>
  );
}

function AfterLogin({ step, setStep, onChange }: { step: number; setStep: (n: number) => void; onChange: () => void }) {
  const { data, reload } = useSettings();
  if (!data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  const nav = (
    <div className="row between" style={{ marginTop: 18 }}>
      <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={step <= 1}>Back</Button>
      {step >= 2 && step <= 5 && <Button onClick={() => setStep(step + 1)}>Skip</Button>}
    </div>
  );
  const next = () => { reload(); onChange(); setStep(step + 1); };
  return (
    <>
      {step === 1 && <Card title="Clinic and hours"><ClinicForm data={data} onSaved={next} saveLabel="Save and continue" /></Card>}
      {step === 2 && <Card title="Chatbot (OpenAI)"><OpenAIForm data={data} onSaved={reload} /><NextIf ok={!!data.secrets.openai_api_key} onNext={next} /></Card>}
      {step === 3 && <Card title="Facebook Messenger"><MetaForm data={data} onSaved={reload} /><NextIf ok={!!data.secrets.meta_page_token} onNext={next} /></Card>}
      {step === 4 && <Card title="SMS (Movider)"><SmsForm data={data} onSaved={reload} /><NextIf ok={!!data.secrets.movider_api_key} onNext={next} /></Card>}
      {step === 5 && <Card title="Email sender"><EmailForm data={data} onSaved={reload} /><NextIf ok={!!data.secrets.resend_api_key} onNext={next} /></Card>}
      {step === 6 && <GoLive data={data} onFinish={async () => { await api.post("/setup/complete"); onChange(); }} />}
      {nav}
    </>
  );
}

function NextIf({ ok, onNext }: { ok: boolean; onNext: () => void }) {
  if (!ok) return null;
  return <div style={{ marginTop: 12 }}><Button variant="primary" onClick={onNext}>Continue</Button></div>;
}

function GoLive({ data, onFinish }: { data: ReturnType<typeof useSettings>["data"]; onFinish: () => void }) {
  const s = data!.secrets;
  const item = (ok: boolean, label: string, note: string) => (
    <div className="row" style={{ alignItems: "flex-start" }}>
      <span className={`badge ${ok ? "green" : "amber"}`} style={{ flex: "none" }}>{ok ? "Ready" : "Test mode"}</span>
      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}><strong>{label}</strong><div className="muted small">{note}</div></div>
    </div>
  );
  return (
    <Card title="Go-live checklist">
      <div className="stack">
        {item(!!data!.settings.clinic_name, "Clinic details", data!.settings.clinic_name || "Missing")}
        {item(!!s.openai_api_key, "Chatbot (OpenAI)", s.openai_api_key ? "Key saved." : "Without a key, the bot gives a fixed reply.")}
        {item(!!s.meta_page_token, "Messenger", s.meta_page_token ? "Page connected." : "Not connected. Messages do not go to Facebook.")}
        {item(!!s.movider_api_key && !!s.movider_api_secret, "SMS", s.movider_api_key ? "Movider connected." : "Texts do not go out.")}
        {item(!!s.resend_api_key && !!data!.settings.email_from, "Email", s.resend_api_key ? "Sender saved." : "Emails go to the log only.")}
        {item(!!data!.settings.email_inbound_address, "Email replies in Inbox", data!.settings.email_inbound_address || "Optional. Patient replies go to the clinic mailbox.")}
        <Alert tone="info">
          Next: import patients (Patients → Import CSV), send a message in Chatbot → Test chat, and book one test appointment.
        </Alert>
        <div className="row wrap">
          <Button variant="primary" onClick={onFinish}>Finish setup</Button>
          <Link to="/" className="muted small">You can change all settings later in Settings.</Link>
        </div>
      </div>
    </Card>
  );
}
