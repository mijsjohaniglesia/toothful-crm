import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { Alert, BackLink, Button, Card, Field, Icon, Input, PageHeader, Segmented, Textarea, useApi, useIsPhone, useToast } from "../../ui";
import { addMonths, fmtDate, fmtPeso, fullName, manilaToday } from "./visit-utils";
import { ADULT_ROWS, CHILD_ROWS, ChartEditor, Legend, SURFACE_LABEL, ToothChart, buildState, conditionLabel, guessDentition } from "./Odontogram";
import { FilesTab, MedicalAlerts } from "./Profile";
import type { MedicalHistory, Patient, Procedure, ToothChange, ToothRecord, Visit } from "./types";

type ProcRow = { tooth: string; surfaces: string; procedure: string; note: string };
const blankProc = (): ProcRow => ({ tooth: "", surfaces: "", procedure: "", note: "" });

const PROCEDURE_FOR: Partial<Record<string, string>> = {
  filled: "Filling", crown: "Crown", root_canal: "Root canal treatment", extracted: "Extraction", implant: "Implant",
  bridge: "Bridge", sealant: "Sealant",
};

function toProcRows(list: Procedure[]): ProcRow[] {
  return list.map((p) => ({ tooth: p.tooth ? String(p.tooth) : "", surfaces: p.surfaces ?? "", procedure: p.procedure, note: p.note ?? "" }));
}
function fromProcRows(rows: ProcRow[]) {
  return rows
    .filter((r) => r.procedure.trim() || r.note.trim())
    .map((r) => ({ tooth: r.tooth.trim() ? Number(r.tooth) : null, surfaces: r.surfaces.trim() || null, procedure: r.procedure.trim(), note: r.note.trim() || null }));
}

const PROCEDURES = ["Check-up", "Oral prophylaxis (cleaning)", "Composite filling", "Extraction", "Root canal treatment", "Crown", "Bridge",
  "Sealant", "Fluoride", "X-ray", "Denture", "Braces adjustment", "Teeth whitening", "Implant"];

/** Desktop: one table row per procedure. Phone: one card per procedure. */
function ProcedureTable({ rows, onChange }: { rows: ProcRow[]; onChange: (r: ProcRow[]) => void }) {
  const phone = useIsPhone();
  const set = (i: number, k: keyof ProcRow, v: string) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const remove = (i: number) => onChange(rows.filter((_, j) => j !== i));
  const tooth = (r: ProcRow, i: number) => (
    <Input value={r.tooth} inputMode="numeric" aria-label="Tooth" onChange={(e) => set(i, "tooth", e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="—" />
  );
  const surf = (r: ProcRow, i: number) => (
    <Input value={r.surfaces} aria-label="Surfaces" onChange={(e) => set(i, "surfaces", e.target.value.toUpperCase())} placeholder="—" />
  );
  const proc = (r: ProcRow, i: number) => (
    <Input value={r.procedure} aria-label="Procedure" onChange={(e) => set(i, "procedure", e.target.value)} placeholder="Procedure" list="procedure-list" />
  );
  const note = (r: ProcRow, i: number) => <Input value={r.note} aria-label="Note" onChange={(e) => set(i, "note", e.target.value)} />;
  const del = (i: number) => (
    <button type="button" className="icon-btn" aria-label="Remove procedure" onClick={() => remove(i)}><Icon name="close" size={14} strokeWidth={2.4} /></button>
  );
  return (
    <div className="stack" style={{ gap: 10 }}>
      {phone ? (
        rows.map((r, i) => (
          <div key={i} className="proc-card">
            <div className="proc-card-head">
              <span className="muted small num">#{i + 1}</span>
              {del(i)}
            </div>
            <Field label="Procedure">{proc(r, i)}</Field>
            <div className="proc-card-pair">
              <Field label="Tooth">{tooth(r, i)}</Field>
              <Field label="Surfaces">{surf(r, i)}</Field>
            </div>
            <Field label="Note">{note(r, i)}</Field>
          </div>
        ))
      ) : (
        <div className="table-wrap">
          <table className="table proc-table">
            <thead><tr><th style={{ width: 90 }}>Tooth</th><th style={{ width: 110 }}>Surfaces</th><th>Procedure</th><th>Note</th><th style={{ width: 50 }} /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{tooth(r, i)}</td>
                  <td>{surf(r, i)}</td>
                  <td>{proc(r, i)}</td>
                  <td>{note(r, i)}</td>
                  <td>{del(i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <datalist id="procedure-list">
        {PROCEDURES.map((x) => <option key={x} value={x} />)}
      </datalist>
      <div><Button size="sm" onClick={() => onChange([...rows, blankProc()])}><Icon name="plus" size={16} />Add procedure</Button></div>
    </div>
  );
}

// ------------------------------------------------------------------ new visit

export function NewVisit() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const appointment = params.get("appointment");
  const nav = useNavigate();
  const toast = useToast();
  const pat = useApi<{ patient: Patient; medical_history: MedicalHistory }>(`/patients/${id}`);
  const chart = useApi<{ records: ToothRecord[] }>(`/odontogram/patients/${id}/chart`);
  const draft = useApi<{ draft: { visit_date: string; procedure: string | null; notes?: string | null; appointment_id: number | null }; existing_visit_id: number | null }>(
    `/odontogram/patients/${id}/visit-draft${appointment ? `?appointment=${encodeURIComponent(appointment)}` : ""}`,
  );
  const [date, setDate] = useState(manilaToday());
  const [procs, setProcs] = useState<ProcRow[]>([blankProc()]);
  const [notes, setNotes] = useState("");
  const [fee, setFee] = useState("");
  const [recall, setRecall] = useState(addMonths(manilaToday(), 6));
  const [changes, setChanges] = useState<ToothChange[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const d = draft.data?.draft;
    if (!d) return;
    setDate(d.visit_date);
    setRecall(addMonths(d.visit_date, 6));
    if (d.procedure) setProcs([{ ...blankProc(), procedure: d.procedure }]);
    if (d.notes) setNotes(d.notes);
  }, [draft.data]);

  // New chart changes suggest a procedure row (tooth + surfaces + procedure name). The dentist can edit or remove it.
  const onChartChange = (next: ToothChange[]) => {
    const added = next.filter((n) => !changes.includes(n));
    setChanges(next);
    const rows = [...procs];
    for (const a of added) {
      const name = PROCEDURE_FOR[a.condition];
      if (!name) continue;
      const surf = a.surface ?? "";
      const existing = rows.find((r) => r.tooth === String(a.tooth) && r.procedure === name);
      if (existing) {
        if (surf && !existing.surfaces.includes(surf)) existing.surfaces += surf;
        continue;
      }
      const emptyIdx = rows.findIndex((r) => !r.tooth && !r.procedure && !r.note);
      const row = { tooth: String(a.tooth), surfaces: surf, procedure: name, note: a.note ?? "" };
      if (emptyIdx >= 0) rows[emptyIdx] = row; else rows.push(row);
    }
    setProcs(rows.map((r) => ({ ...r })));
  };

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      for (const r of procs) {
        if (r.tooth && !/^[1-8][1-8]$/.test(r.tooth)) throw new Error(`Tooth "${r.tooth}" is not a valid number.`);
      }
      const res = await api.post<{ visit: Visit }>(`/odontogram/patients/${id}/visits`, {
        visit_date: date,
        appointment_id: draft.data?.draft.appointment_id ?? null,
        procedures: fromProcRows(procs),
        notes,
        fee: fee === "" ? null : Number(fee),
        next_recall_date: recall || null,
        changes,
      });
      toast("Visit saved");
      nav(`/patients/${id}/visits/${res.visit.id}`, { replace: true });
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  if (pat.error) return <Alert tone="error">{pat.error}</Alert>;
  if (draft.error) return <Alert tone="error">{draft.error}</Alert>;
  if (!pat.data || !chart.data || !draft.data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  const p = pat.data.patient;

  if (draft.data.existing_visit_id) {
    return (
      <>
        <BackLink to={`/patients/${id}`} label={fullName(p)} />
        <PageHeader title="New visit" sub={fullName(p)} />
        <Alert tone="info">
          This appointment has a saved visit. <Link to={`/patients/${id}/visits/${draft.data.existing_visit_id}`}>Open it</Link>
        </Alert>
      </>
    );
  }

  return (
    <>
      <BackLink to={`/patients/${id}`} label={fullName(p)} />
      <div className="small hide-phone" style={{ marginBottom: 8 }}><Link to={`/patients/${id}`}>← {fullName(p)}</Link></div>
      <PageHeader
        title="New visit"
        sub={<>{fullName(p)}{appointment && <span> · <Icon name="calendar" size={15} style={{ verticalAlign: -2 }} /> Appointment</span>}</>}
        actions={<Link className="btn hide-phone" to={`/patients/${id}`}>Cancel</Link>}
      />
      <MedicalAlerts mh={pat.data.medical_history} />
      <div className="stack" style={{ gap: 18, marginTop: 14 }}>
        <Card title="Visit">
          <div className="grid-3">
            <Field label="Visit date"><Input type="date" value={date} max={manilaToday()} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="Fee (₱)">
              <Input type="number" min={0} step="any" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0" />
            </Field>
            <Field label="Next recall" hint={<span className="chips">
              {[3, 6, 12].map((m) => <button key={m} type="button" className="chip" onClick={() => setRecall(addMonths(date, m))}>{m} mo</button>)}
              <button type="button" className="chip" onClick={() => setRecall("")}>None</button>
            </span>}>
              <Input type="date" value={recall} onChange={(e) => setRecall(e.target.value)} />
            </Field>
          </div>
        </Card>
        <Card title="Tooth chart">
          <ChartEditor records={chart.data.records} pending={changes} onChange={onChartChange} birthday={p.birthday} />
        </Card>
        <Card title="Procedures">
          <ProcedureTable rows={procs} onChange={setProcs} />
        </Card>
        <Card title="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} placeholder="Work done, next steps" />
        </Card>
        {err && <Alert tone="error">{err}</Alert>}
        <div className="save-bar">
          <Button variant="primary" busy={busy} onClick={save}><Icon name="check" size={18} />Save visit</Button>
          <span className="muted small">Add files after you save.</span>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ visit detail / edit

export function VisitDetail() {
  const { id, vid } = useParams();
  const toast = useToast();
  const { data, error, reload } = useApi<{ visit: Visit; records: ToothRecord[]; attachments: unknown[] }>(`/odontogram/visits/${vid}`);
  const pat = useApi<{ patient: Patient; medical_history: MedicalHistory }>(`/patients/${id}`);
  const chart = useApi<{ records: ToothRecord[] }>(`/odontogram/patients/${id}/chart?visit=${vid}`);
  const [editing, setEditing] = useState(false);
  const [procs, setProcs] = useState<ProcRow[]>([]);
  const [notes, setNotes] = useState("");
  const [fee, setFee] = useState("");
  const [recall, setRecall] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dentition, setDentition] = useState<"adult" | "child" | null>(null);
  const state = useMemo(() => buildState(chart.data?.records ?? []), [chart.data]);
  const changed = useMemo(() => new Set((data?.records ?? []).map((r) => r.tooth)), [data]);

  const startEdit = () => {
    if (!data) return;
    setProcs(toProcRows(data.visit.procedures).concat(data.visit.procedures.length ? [] : [blankProc()]));
    setNotes(data.visit.notes ?? "");
    setFee(data.visit.fee === null ? "" : String(data.visit.fee));
    setRecall(data.visit.next_recall_date ?? "");
    setEditing(true);
  };
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api.put(`/odontogram/visits/${vid}`, { procedures: fromProcRows(procs), notes, fee: fee === "" ? null : Number(fee), next_recall_date: recall || null });
      toast("Visit saved");
      setEditing(false);
      reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (error) return <Alert tone="error">{error}</Alert>;
  if (!data || !pat.data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  const v = data.visit;
  const p = pat.data.patient;
  const dent = dentition ?? guessDentition(chart.data?.records ?? [], p.birthday);

  return (
    <>
      <BackLink to={`/patients/${id}?tab=visits`} label={fullName(p)} />
      <div className="small hide-phone" style={{ marginBottom: 8 }}><Link to={`/patients/${id}?tab=visits`}>← {fullName(p)}</Link></div>
      <PageHeader
        title={fmtDate(v.visit_date)}
        sub={<>Visit · {fullName(p)}</>}
        actions={!editing && <Button onClick={startEdit}><Icon name="edit" size={18} />Edit</Button>}
      />
      <div className="stack" style={{ gap: 18 }}>
        {editing ? (
          <Card title="Edit visit">
            <div className="stack">
              <div className="grid-3">
                <Field label="Fee (₱)"><Input type="number" min={0} step="any" value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
                <Field label="Next recall"><Input type="date" value={recall} onChange={(e) => setRecall(e.target.value)} /></Field>
              </div>
              <ProcedureTable rows={procs} onChange={setProcs} />
              <Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} /></Field>
              <p className="small muted">To change the chart, use the Chart tab of the patient.</p>
              {err && <Alert tone="error">{err}</Alert>}
              <div className="save-bar">
                <Button variant="primary" busy={busy} onClick={save}>Save</Button>
                <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
              </div>
            </div>
          </Card>
        ) : (
          <div className="grid-2" style={{ alignItems: "start" }}>
            <Card title="Procedures">
              {v.procedures.length === 0 ? <p className="muted">None.</p> : (
                <ul className="plain">
                  {v.procedures.map((x, i) => (
                    <li key={i}>
                      {x.tooth && <b>{x.tooth}{x.surfaces ? ` ${x.surfaces}` : ""} · </b>}{x.procedure}
                      {x.note && <span className="muted"> — {x.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {v.notes && <div style={{ marginTop: 12, whiteSpace: "pre-wrap" }}>{v.notes}</div>}
            </Card>
            <Card title="Summary">
              <div className="kv"><span>Fee</span><div>{fmtPeso(v.fee)}</div></div>
              <div className="kv"><span>Next recall</span><div>{fmtDate(v.next_recall_date)}</div></div>
              <div className="kv"><span>Appointment</span><div>{v.appointment_id ? "Yes" : "No"}</div></div>
              <div className="kv"><span>Chart changes</span><div>
                {data.records.length === 0 ? "None" : data.records.map((r) => `${r.tooth}${r.surface ? ` ${r.surface}` : ""} ${conditionLabel(r.condition).toLowerCase()}`).join(", ")}
              </div></div>
            </Card>
          </div>
        )}
        <Card
          title={<div className="row wrap"><h2>Chart after visit</h2>
            <Segmented<"adult" | "child">
              value={dent}
              onChange={setDentition}
              options={[{ value: "adult", label: "Adult" }, { value: "child", label: "Child" }]}
            /></div>}
          actions={<span className="small muted row" style={{ gap: 6 }}><span className="dot teal" /> Changed</span>}
        >
          <div className="chart-wrap">
            <ToothChart rows={dent === "adult" ? ADULT_ROWS : CHILD_ROWS} state={state} pendingTeeth={changed} />
          </div>
          <Legend />
          {data.records.length > 0 && (
            <ul className="plain small" style={{ marginTop: 10 }}>
              {data.records.map((r) => (
                <li key={r.id}><b>{r.tooth}</b> {r.surface ? SURFACE_LABEL[r.surface] : "whole tooth"}: {conditionLabel(r.condition)}{r.note && <span className="muted"> — {r.note}</span>}</li>
              ))}
            </ul>
          )}
        </Card>
        <h2 style={{ marginTop: 6 }}>Files</h2>
        <FilesTab p={p} visits={[v]} visitId={v.id} />
      </div>
    </>
  );
}
