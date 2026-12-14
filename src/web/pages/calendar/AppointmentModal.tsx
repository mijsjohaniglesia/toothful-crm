import { useCan } from "../../access";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api";
import { fmtDateTime, manilaToIso } from "../../format";
import { Alert, Badge, Button, Icon, Field, Input, Modal, PatientPicker, Select, Textarea, useToast, type PatientLite } from "../../ui";
import { dayHours, isoDate, isoHhmm, PROCEDURES, STATUS_LABEL, STATUS_TONE, type Appt, type CalConfig, type Status } from "./model";

const STATUS_OPTIONS = (Object.keys(STATUS_LABEL) as Status[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }));

/** Book a new appointment (id = null) or open and edit an existing one. */
export default function AppointmentModal({ id, initialDate, initialTime, config, onClose, onSaved }: {
  id: number | null;
  initialDate?: string;
  initialTime?: string;
  config: CalConfig;
  onClose: () => void;
  onSaved: () => void;
}) {
  const nav = useNavigate();
  const toast = useToast();
  const [loaded, setLoaded] = useState<Appt | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [quickAdd, setQuickAdd] = useState(false);
  const [np, setNp] = useState({ first_name: "", last_name: "", mobile: "", email: "" });
  const startDate = initialDate ?? "";
  const [date, setDate] = useState(startDate);
  const [time, setTime] = useState(() => {
    if (initialTime) return initialTime;
    if (!startDate) return "09:00";
    const h = dayHours(config.hours, startDate);
    return h.closed ? "09:00" : h.open;
  });
  const [duration, setDuration] = useState(String(config.appointment_default_min));
  const [procedure, setProcedure] = useState("");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<Status>("booked");

  const clinical = useCan()("clinical");
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id === null) return;
    api.get<{ appointment: Appt }>(`/appointments/${id}`)
      .then(({ appointment: a }) => {
        setLoaded(a);
        setPatient({ id: a.patient_id, first_name: a.first_name, last_name: a.last_name, mobile: a.mobile, email: a.email ?? null });
        setDate(isoDate(a.starts_at));
        setTime(isoHhmm(a.starts_at));
        setDuration(String(a.duration_min));
        setProcedure(a.procedure ?? "");
        setNotes(a.notes ?? "");
        setStatus(a.status);
      })
      .catch((e: Error) => setLoadError(e.message));
  }, [id]);

  // Any change to the time makes old warnings stale.
  useEffect(() => { setWarnings(null); }, [date, time, duration]);

  const visitUrl = (patientId: number, apptId: number) => `/patients/${patientId}/visit/new?appointment=${apptId}`;

  async function save(override: boolean) {
    setError(null);
    if (!date || !time) return setError("Pick a date and time");
    const mins = Number(duration);
    if (!Number.isInteger(mins) || mins < 5 || mins > 480) return setError("Length must be 5 to 480 minutes");
    if (!quickAdd && !patient) return setError("Pick a patient, or add a new one");
    if (quickAdd && (!np.first_name.trim() || !np.last_name.trim())) return setError("Type the new patient's first and last name");
    const startsAt = manilaToIso(date, time);
    setBusy(true);
    try {
      if (!override) {
        const { warnings: w } = await api.post<{ warnings: string[] }>("/appointments/check", { starts_at: startsAt, duration_min: mins, id });
        if (w.length) { setWarnings(w); return; }
      }
      let patientId = patient?.id ?? 0;
      if (quickAdd) {
        const { patient: created } = await api.post<{ patient: PatientLite }>("/patients", {
          first_name: np.first_name.trim(), last_name: np.last_name.trim(),
          mobile: np.mobile.trim() || null, email: np.email.trim() || null, status: "active",
        });
        patientId = created.id;
        setPatient(created);
        setQuickAdd(false);
      }
      const body = { patient_id: patientId, starts_at: startsAt, duration_min: mins, procedure, notes, status };
      const { appointment } = id === null
        ? await api.post<{ appointment: Appt }>("/appointments", body)
        : await api.put<{ appointment: Appt }>(`/appointments/${id}`, body);
      if (appointment.status === "done" && loaded?.status !== "done" && clinical) {
        toast("Marked done. Fill in the visit record.");
        nav(visitUrl(appointment.patient_id, appointment.id));
        return;
      }
      toast(id === null ? "Appointment booked" : "Appointment saved");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function setQuickStatus(s: Status) {
    if (!loaded) return;
    setBusy(true);
    setError(null);
    try {
      const { appointment } = await api.post<{ appointment: Appt }>(`/appointments/${loaded.id}/status`, { status: s });
      if (s === "done" && clinical) {
        toast("Marked done. Fill in the visit record.");
        nav(visitUrl(appointment.patient_id, appointment.id));
        return;
      }
      toast(`Marked ${STATUS_LABEL[s].toLowerCase()}`);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!loaded || !window.confirm("Delete this appointment? Use Cancel instead if the patient cancelled.")) return;
    setBusy(true);
    try {
      await api.del(`/appointments/${loaded.id}`);
      toast("Appointment deleted");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const isEdit = id !== null;
  if (isEdit && !loaded) {
    return (
      <Modal title="Appointment" onClose={onClose}>
        {loadError ? <Alert tone="error">{loadError}</Alert> : <div className="muted"><span className="spinner" aria-label="Loading" /></div>}
      </Modal>
    );
  }

  const footer = (
    <>
      {isEdit && <Button variant="danger" onClick={remove} disabled={busy} style={{ marginRight: "auto" }}>Delete</Button>}
      <Button onClick={onClose} disabled={busy}>Close</Button>
      {warnings ? (
        <Button variant="primary" busy={busy} onClick={() => save(true)}>Save anyway</Button>
      ) : (
        <Button variant="primary" busy={busy} onClick={() => save(false)}>{isEdit ? "Save" : "Book"}</Button>
      )}
    </>
  );

  return (
    <Modal title={isEdit ? "Appointment" : "New appointment"} onClose={onClose} footer={footer}>
      <div className="stack">
        {loaded && (
          <div className="row between">
            <div className="row">
              <Badge tone={STATUS_TONE[loaded.status]}>{STATUS_LABEL[loaded.status]}</Badge>
              {loaded.status_changed_at && <span className="muted small">{fmtDateTime(loaded.status_changed_at)}</span>}
            </div>
            <a href={`/patients/${loaded.patient_id}`} onClick={(e) => { e.preventDefault(); nav(`/patients/${loaded.patient_id}`); }}><Icon name="user" size={16} style={{ verticalAlign: -3, marginRight: 4 }} />Patient</a>
          </div>
        )}
        {loaded && (
          <div className="appt-status-row">
            {loaded.status !== "confirmed" && loaded.status === "booked" && (
              <Button size="sm" disabled={busy} onClick={() => setQuickStatus("confirmed")}><Icon name="check" size={16} />Confirm</Button>
            )}
            {loaded.status !== "done" && (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => setQuickStatus("done")}><Icon name={clinical ? "file" : "check"} size={16} />{clinical ? "Done + visit" : "Done"}</Button>
            )}
            {loaded.status === "done" && clinical && (
              <Button size="sm" disabled={busy} onClick={() => nav(visitUrl(loaded.patient_id, loaded.id))}><Icon name="file" size={16} />Visit record</Button>
            )}
            {loaded.status !== "no_show" && loaded.status !== "done" && (
              <Button size="sm" disabled={busy} onClick={() => setQuickStatus("no_show")}>No-show</Button>
            )}
            {loaded.status !== "cancelled" && loaded.status !== "done" && (
              <Button size="sm" variant="danger" disabled={busy} onClick={() => setQuickStatus("cancelled")}>Cancel</Button>
            )}
            {(loaded.status === "cancelled" || loaded.status === "no_show") && (
              <Button size="sm" disabled={busy} onClick={() => setQuickStatus("booked")}>Rebook</Button>
            )}
          </div>
        )}

        <Field label="Patient">
          {quickAdd ? (
            <div className="stack" style={{ gap: 8 }}>
              <div className="grid-2">
                <Input placeholder="First name" value={np.first_name} onChange={(e) => setNp({ ...np, first_name: e.target.value })} autoFocus />
                <Input placeholder="Last name" value={np.last_name} onChange={(e) => setNp({ ...np, last_name: e.target.value })} />
              </div>
              <div className="grid-2">
                <Input placeholder="Mobile (09XX…)" value={np.mobile} onChange={(e) => setNp({ ...np, mobile: e.target.value })} />
                <Input placeholder="Email (optional)" type="email" value={np.email} onChange={(e) => setNp({ ...np, email: e.target.value })} />
              </div>
              <div><Button size="sm" variant="ghost" onClick={() => setQuickAdd(false)}><Icon name="search" size={16} />Find patient</Button></div>
            </div>
          ) : (
            <div className="stack" style={{ gap: 6 }}>
              <PatientPicker value={patient} onChange={setPatient} />
              {!patient && <div><Button size="sm" variant="ghost" onClick={() => setQuickAdd(true)}><Icon name="plus" size={16} />New patient</Button></div>}
            </div>
          )}
        </Field>

        <div className="grid-3">
          <Field label="Date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Time"><Input type="time" step={900} value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          <Field label="Minutes">
            <Input type="number" min={5} max={480} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} />
          </Field>
        </div>

        <div className="grid-2">
          <Field label="Procedure">
            <Input list="toothful-procedures" value={procedure} placeholder="Cleaning" onChange={(e) => setProcedure(e.target.value)} />
            <datalist id="toothful-procedures">{PROCEDURES.map((p) => <option key={p} value={p} />)}</datalist>
          </Field>
          <Field label="Status">
            <Select options={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.target.value as Status)} />
          </Field>
        </div>

        <Field label="Notes"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>

        {warnings && (
          <Alert tone="warn">
            <strong>Check:</strong>
            <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            <div style={{ marginTop: 6 }}>Change the time, or select "Save anyway".</div>
          </Alert>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
