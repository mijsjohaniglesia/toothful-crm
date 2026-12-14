import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../../api";
import { Alert, BackLink, Button, Card, Checkbox, Field, Icon, Input, PageHeader, Select, Textarea, useApi, useToast } from "../../ui";
import { fullName, manilaToday } from "../../format";
import type { MedicalHistory, Patient } from "./types";

type Form = {
  first_name: string; last_name: string; birthday: string; sex: string; mobile: string; email: string; address: string;
  emergency_contact_name: string; emergency_contact_mobile: string; source: string; status: string; recall_date: string;
  privacy_consent: boolean; privacy_consent_date: string; email_consent: boolean; notes: string;
};
type Med = { allergies: string; conditions: string; medications: string; blood_pressure_note: string; alerts: string };

const EMPTY: Form = {
  first_name: "", last_name: "", birthday: "", sex: "", mobile: "", email: "", address: "",
  emergency_contact_name: "", emergency_contact_mobile: "", source: "", status: "active", recall_date: "",
  privacy_consent: false, privacy_consent_date: "", email_consent: false, notes: "",
};
const EMPTY_MED: Med = { allergies: "", conditions: "", medications: "", blood_pressure_note: "", alerts: "" };

const SOURCES = ["Facebook", "Messenger", "Instagram", "TikTok", "Google", "Referral", "Walk-in", "HMO", "Other"];

function fromPatient(p: Patient): Form {
  return {
    first_name: p.first_name, last_name: p.last_name, birthday: p.birthday ?? "", sex: p.sex ?? "", mobile: p.mobile ?? "",
    email: p.email ?? "", address: p.address ?? "", emergency_contact_name: p.emergency_contact_name ?? "",
    emergency_contact_mobile: p.emergency_contact_mobile ?? "", source: p.source ?? "", status: p.status,
    recall_date: p.recall_date ?? "", privacy_consent: !!p.privacy_consent, privacy_consent_date: p.privacy_consent_date ?? "",
    email_consent: !!p.email_consent, notes: p.notes ?? "",
  };
}
function fromMed(m: MedicalHistory): Med {
  return {
    allergies: m.allergies ?? "", conditions: m.conditions ?? "", medications: m.medications ?? "",
    blood_pressure_note: m.blood_pressure_note ?? "", alerts: m.alerts ?? "",
  };
}

export function NewPatient() {
  return <PatientEditor />;
}

export function EditPatient() {
  const { id } = useParams();
  const { data, error } = useApi<{ patient: Patient; medical_history: MedicalHistory }>(`/patients/${id}`);
  if (error) return <Alert tone="error">{error}</Alert>;
  if (!data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  return <PatientEditor patient={data.patient} medical={data.medical_history} />;
}

function PatientEditor({ patient, medical }: { patient?: Patient; medical?: MedicalHistory }) {
  const nav = useNavigate();
  const toast = useToast();
  const [f, setF] = useState<Form>(patient ? fromPatient(patient) : EMPTY);
  const [m, setM] = useState<Med>(medical ? fromMed(medical) : EMPTY_MED);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resubscribe, setResubscribe] = useState(false);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF({ ...f, [k]: e.target.value });
  const setMed = (k: keyof Med) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setM({ ...m, [k]: e.target.value });

  const save = async () => {
    if (!f.first_name.trim() || !f.last_name.trim()) { setError("Enter the first and last name."); return; }
    setBusy(true); setError(null);
    try {
      const body = { ...f, resubscribe, privacy_consent_date: f.privacy_consent ? (f.privacy_consent_date || manilaToday()) : null };
      const res = patient
        ? await api.put<{ patient: Patient }>(`/patients/${patient.id}`, body)
        : await api.post<{ patient: Patient }>("/patients", body);
      await api.put(`/patients/${res.patient.id}/medical`, m);
      toast(patient ? "Saved" : "Patient added");
      nav(`/patients/${res.patient.id}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const back = patient ? `/patients/${patient.id}` : "/patients";
  return (
    <>
      <BackLink to={back} label={patient ? fullName(patient) : "Patients"} />
      <PageHeader
        title={patient ? "Edit patient" : "New patient"}
        sub={patient ? fullName(patient) : undefined}
        actions={<Link className="btn hide-phone" to={back}>Cancel</Link>}
      />
      <div className="stack" style={{ gap: 18, maxWidth: 980 }}>
        {error && <Alert tone="error">{error}</Alert>}
        <Card title="Details">
          <div className="stack">
            <div className="grid-3">
              <Field label="First name *"><Input value={f.first_name} onChange={set("first_name")} autoFocus /></Field>
              <Field label="Last name *"><Input value={f.last_name} onChange={set("last_name")} /></Field>
              <Field label="Birthday"><Input type="date" value={f.birthday} onChange={set("birthday")} max={manilaToday()} /></Field>
            </div>
            <div className="grid-3">
              <Field label="Sex">
                <Select value={f.sex} onChange={set("sex")} options={[
                  { value: "", label: "—" }, { value: "F", label: "Female" }, { value: "M", label: "Male" }, { value: "Other", label: "Other" },
                ]} />
              </Field>
              <Field label="Mobile"><Input value={f.mobile} onChange={set("mobile")} placeholder="0917 123 4567" /></Field>
              <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} /></Field>
            </div>
            <Field label="Address"><Input value={f.address} onChange={set("address")} /></Field>
            <div className="grid-3">
              <Field label="Emergency contact"><Input value={f.emergency_contact_name} onChange={set("emergency_contact_name")} /></Field>
              <Field label="Emergency mobile"><Input value={f.emergency_contact_mobile} onChange={set("emergency_contact_mobile")} /></Field>
              <Field label="Source">
                <Input list="patient-sources" value={f.source} onChange={set("source")} placeholder="Facebook, referral" />
                <datalist id="patient-sources">{SOURCES.filter(Boolean).map((s) => <option key={s} value={s} />)}</datalist>
              </Field>
            </div>
            <div className="grid-3">
              <Field label="Status">
                <Select value={f.status} onChange={set("status")} options={[
                  { value: "active", label: "Active" }, { value: "recall_due", label: "Recall due" },
                  { value: "lead", label: "Lead" }, { value: "inactive", label: "Inactive" },
                ]} />
              </Field>
              <Field label="Next recall"><Input type="date" value={f.recall_date} onChange={set("recall_date")} /></Field>
            </div>
            <Field label="Notes"><Textarea value={f.notes} onChange={set("notes")} rows={2} /></Field>
          </div>
        </Card>

        <Card title="Medical history">
          <div className="stack">
            <Field label="Alerts" hint="Shows in red on the profile.">
              <Textarea value={m.alerts} onChange={setMed("alerts")} rows={2} className="alert-input" />
            </Field>
            <div className="grid-2">
              <Field label="Allergies"><Input value={m.allergies} onChange={setMed("allergies")} placeholder="Penicillin, latex" /></Field>
              <Field label="Blood pressure note"><Input value={m.blood_pressure_note} onChange={setMed("blood_pressure_note")} placeholder="140/90" /></Field>
            </div>
            <div className="grid-2">
              <Field label="Conditions"><Textarea value={m.conditions} onChange={setMed("conditions")} rows={2} /></Field>
              <Field label="Medications"><Textarea value={m.medications} onChange={setMed("medications")} rows={2} /></Field>
            </div>
          </div>
        </Card>

        <Card title="Consent">
          <div className="stack">
            <Checkbox
              checked={f.privacy_consent}
              onChange={(v) => setF({ ...f, privacy_consent: v, privacy_consent_date: v ? (f.privacy_consent_date || manilaToday()) : "" })}
              label="Patient agrees that the clinic keeps their personal and health data (Data Privacy Act of 2012)"
            />
            {f.privacy_consent && (
              <Field label="Date of consent">
                <Input type="date" style={{ maxWidth: 220 }} value={f.privacy_consent_date} onChange={set("privacy_consent_date")} max={manilaToday()} />
              </Field>
            )}
            <Checkbox
              checked={f.email_consent}
              onChange={(v) => setF({ ...f, email_consent: v })}
              label="Patient agrees to get emails (reminders, recall, news)"
            />
            {patient?.email_unsubscribed_at && !resubscribe && (
              <Alert tone="warn">
                <div className="row wrap between">
                  <span>Patient unsubscribed. The clinic sends no emails.</span>
                  <Button size="sm" onClick={() => { setResubscribe(true); setF({ ...f, email_consent: true }); }}>
                    Patient asks for emails again
                  </Button>
                </div>
              </Alert>
            )}
            {resubscribe && <Alert tone="info">Emails start again when you save.</Alert>}
          </div>
        </Card>
        <div className="save-bar">
          <Button variant="primary" busy={busy} onClick={save}><Icon name="check" size={18} />{patient ? "Save" : "Add patient"}</Button>
        </div>
      </div>
    </>
  );
}
