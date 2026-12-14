import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useCan } from "../../access";
import { api } from "../../api";
import {
  Alert, Avatar, BackLink, Badge, Button, Card, Cell, CellList, Empty, Field, Icon, Input, Modal, Segmented, Select, Tabs,
  useApi, useIsPhone, useToast,
} from "../../ui";
import { fmtDate, fmtDateTime, fmtPeso, fullName, manilaToday } from "../../format";
import {
  ADULT_ROWS, CHILD_ROWS, ChartEditor, Legend, SURFACE_LABEL, ToothChart, buildState, conditionLabel, guessDentition,
} from "./Odontogram";
import {
  STATUS_LABEL, STATUS_TONE, type Attachment, type MedicalHistory, type Patient, type ToothChange, type ToothRecord, type Visit,
} from "./types";

type Tab = "overview" | "chart" | "visits" | "files" | "privacy";

export default function Profile() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const can = useCan();
  const clinical = can("clinical");
  const asked = (params.get("tab") ?? "overview") as Tab;
  const tab = clinical || asked === "privacy" ? asked : "overview";
  const { data, error, reload } = useApi<{ patient: Patient; medical_history: MedicalHistory }>(`/patients/${id}`);
  const visits = useApi<{ visits: Visit[] }>(clinical ? `/odontogram/patients/${id}/visits` : null);

  if (error) return <Alert tone="error">{error}</Alert>;
  if (!data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  const p = data.patient;
  const mh = data.medical_history;
  const age = p.birthday ? Math.floor((Date.now() - new Date(`${p.birthday}T00:00:00+08:00`).getTime()) / (365.25 * 86_400_000)) : null;
  const tel = p.mobile ? p.mobile.replace(/[^\d+]/g, "") : "";

  return (
    <>
      <BackLink to="/patients" label="Patients" />
      <div className="small hide-phone" style={{ marginBottom: 8 }}><Link to="/patients">← Patients</Link></div>
      <div className="pf-head">
        <Avatar name={fullName(p)} size={60} />
        <div className="pf-id">
          <h1>{fullName(p)}</h1>
          <div className="pf-meta">
            <Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge>
            {age !== null && <span className="num">{age} yrs</span>}
            {p.sex && <span>{p.sex === "F" ? "F" : p.sex === "M" ? "M" : "Other"}</span>}
            {p.recall_date && <span className={p.status === "recall_due" ? "red" : ""}><Icon name="recall" size={14} style={{ verticalAlign: -2 }} /> {fmtDate(p.recall_date)}</span>}
          </div>
        </div>
        <div className="pf-actions">
          {tel && <a className="pf-act" href={`tel:${tel}`} aria-label={`Call ${p.mobile}`} title={p.mobile ?? ""}><Icon name="phone" size={20} /></a>}
          {p.email && <a className="pf-act" href={`mailto:${p.email}`} aria-label={`Email ${p.email}`} title={p.email}><Icon name="emails" size={20} /></a>}
          <Link className="pf-act" to={`/patients/${p.id}/edit`} aria-label="Edit patient"><Icon name="edit" size={20} /></Link>
          {clinical && <Link className="btn primary pf-visit" to={`/patients/${p.id}/visit/new`}><Icon name="plus" size={18} />New visit</Link>}
        </div>
      </div>
      <MedicalAlerts mh={mh} />
      {!p.privacy_consent && (
        <Alert tone="warn">No data privacy consent. <Link to={`/patients/${p.id}/edit`}>Add consent</Link></Alert>
      )}
      <div style={{ height: 14 }} />
      <Tabs<Tab>
        value={tab}
        onChange={(v) => setParams(v === "overview" ? {} : { tab: v }, { replace: true })}
        tabs={[
          { value: "overview", label: "Overview" },
          ...(clinical ? [
            { value: "chart" as const, label: "Chart" },
            { value: "visits" as const, label: `Visits${visits.data ? ` (${visits.data.visits.length})` : ""}` },
            { value: "files" as const, label: "Files" },
          ] : []),
          { value: "privacy", label: "Privacy" },
        ]}
      />
      {tab === "overview" && <Overview p={p} mh={mh} visits={visits.data?.visits ?? []} />}
      {tab === "chart" && <ChartTab p={p} visits={visits.data?.visits ?? []} />}
      {tab === "visits" && <VisitsTab p={p} visits={visits.data?.visits ?? null} />}
      {tab === "files" && <FilesTab p={p} visits={visits.data?.visits ?? []} />}
      {tab === "privacy" && <PrivacyTab p={p} onChange={reload} />}
    </>
  );
}

export function MedicalAlerts({ mh }: { mh: MedicalHistory }) {
  const items: ReactNode[] = [];
  if (mh.alerts) items.push(<div key="a"><Icon name="alert" size={18} style={{ verticalAlign: -3 }} /> <b>Alert:</b> {mh.alerts}</div>);
  if (mh.allergies) items.push(<div key="b"><b>Allergies:</b> {mh.allergies}</div>);
  if (!items.length) return null;
  return <div className="med-alert" role="alert">{items}</div>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <span>{label}</span>
      <div>{children || <span className="muted">—</span>}</div>
    </div>
  );
}

function Overview({ p, mh, visits }: { p: Patient; mh: MedicalHistory; visits: Visit[] }) {
  const clinical = useCan()("clinical");
  const last = visits[0];
  return (
    <div className="grid-2" style={{ alignItems: "start" }}>
      <Card title="Details" actions={<Link className="btn sm" to={`/patients/${p.id}/edit`}>Edit</Link>}>
        <Row label="Birthday">{p.birthday ? fmtDate(p.birthday) : null}</Row>
        <Row label="Mobile">{p.mobile}</Row>
        <Row label="Email">
          {p.email}
          {p.email && (
            <div className="small muted">
              {p.email_unsubscribed_at ? `Unsubscribed ${fmtDate(p.email_unsubscribed_at)}` : p.email_consent ? "OK to email" : "No email consent"}
            </div>
          )}
        </Row>
        <Row label="Address">{p.address}</Row>
        <Row label="Emergency contact">
          {p.emergency_contact_name && <>{p.emergency_contact_name} {p.emergency_contact_mobile && <span className="muted">· {p.emergency_contact_mobile}</span>}</>}
        </Row>
        <Row label="Source">{p.source}</Row>
        <Row label="Privacy consent">{p.privacy_consent ? `Yes, ${fmtDate(p.privacy_consent_date)}` : <span className="red">Not yet</span>}</Row>
        <Row label="Notes">{p.notes && <span style={{ whiteSpace: "pre-wrap" }}>{p.notes}</span>}</Row>
        <Row label="Added">{fmtDate(p.created_at)}</Row>
      </Card>
      <div className="stack" style={{ gap: 16 }}>
        <Card title="Medical history" actions={<Link className="btn sm" to={`/patients/${p.id}/edit`}>Edit</Link>}>
          <Row label="Alerts">{mh.alerts && <span className="red"><b>{mh.alerts}</b></span>}</Row>
          <Row label="Allergies">{mh.allergies && <span className="red">{mh.allergies}</span>}</Row>
          <Row label="Conditions">{mh.conditions}</Row>
          <Row label="Medications">{mh.medications}</Row>
          <Row label="Blood pressure">{mh.blood_pressure_note}</Row>
          {mh.updated_at && <div className="small muted" style={{ marginTop: 8 }}>Updated {fmtDate(mh.updated_at)}</div>}
        </Card>
        {clinical && <Card title="Last visit" actions={<Link className="btn sm" to={`?tab=visits`}>All</Link>}>
          {last ? (
            <div className="stack" style={{ gap: 6 }}>
              <Link to={`/patients/${p.id}/visits/${last.id}`}><b>{fmtDate(last.visit_date)}</b></Link>
              <div>{last.procedures.map((x) => x.procedure).filter(Boolean).join(", ") || <span className="muted">No procedures</span>}</div>
              {last.notes && <div className="small muted">{last.notes}</div>}
            </div>
          ) : (
            <p className="muted">No visits.</p>
          )}
        </Card>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ chart tab

function ChartTab({ p, visits }: { p: Patient; visits: Visit[] }) {
  const [asOf, setAsOf] = useState<string>(""); // "" = today, else visit id
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<ToothChange[]>([]);
  const [date, setDate] = useState(manilaToday());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const phone = useIsPhone();
  const chart = useApi<{ records: ToothRecord[]; as_of: string | null; visit: Visit | null }>(
    `/odontogram/patients/${p.id}/chart${asOf ? `?visit=${asOf}` : ""}`,
  );
  const history = useApi<{ records: ToothRecord[] }>(`/odontogram/patients/${p.id}/history`);
  const records = chart.data?.records ?? [];
  const [dentition, setDentition] = useState<"adult" | "child" | null>(null);
  const dent = dentition ?? guessDentition(records, p.birthday);
  const state = useMemo(() => buildState(records), [records]);

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api.post(`/odontogram/patients/${p.id}/records`, { date, changes: pending });
      toast("Chart saved");
      setPending([]); setEditing(false);
      chart.reload(); history.reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (editing) {
    return (
      <Card title="Edit chart" actions={<Button variant="ghost" onClick={() => { setEditing(false); setPending([]); }}>Cancel</Button>}>
        <div className="stack">
          <p className="muted small">For work in a visit, use <Link to={`/patients/${p.id}/visit/new`}>New visit</Link>.</p>
          <ChartEditor records={records} pending={pending} onChange={setPending} birthday={p.birthday} />
          {err && <Alert tone="error">{err}</Alert>}
          <div className="pf-date">
            <Field label="Date found"><Input type="date" value={date} max={manilaToday()} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
          <div className="save-bar">
            <Button variant="primary" busy={busy} disabled={!pending.length} onClick={save}>Save {pending.length || ""} change{pending.length === 1 ? "" : "s"}</Button>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card
        title={
          <div className="row wrap pf-chart-tools">
            <Select
              aria-label="Chart date"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              options={[
                { value: "", label: "Today" },
                ...visits.map((v) => ({ value: String(v.id), label: `Visit ${fmtDate(v.visit_date)}` })),
              ]}
            />
            <Segmented<"adult" | "child">
              value={dent}
              onChange={setDentition}
              options={[{ value: "adult", label: "Adult" }, { value: "child", label: "Child" }]}
            />
          </div>
        }
        actions={!asOf && <Button onClick={() => setEditing(true)}><Icon name="edit" size={18} />Edit</Button>}
      >
        {asOf && chart.data?.visit && (
          <Alert tone="info">
            Chart after the visit on {fmtDate(chart.data.visit.visit_date)}.{" "}
            <Link to={`/patients/${p.id}/visits/${chart.data.visit.id}`}>Open visit</Link>
          </Alert>
        )}
        {chart.error && <Alert tone="error">{chart.error}</Alert>}
        <div className="chart-wrap">
          <ToothChart rows={dent === "adult" ? ADULT_ROWS : CHILD_ROWS} state={state} />
        </div>
        <Legend />
        {records.length === 0 && chart.data && <p className="muted" style={{ marginTop: 10 }}>No findings.</p>}
      </Card>
      <Card title="Chart history" flush>
        {history.data && history.data.records.length === 0 ? (
          <Empty title="No history" />
        ) : phone ? (
          <div className="pf-cells">
            {(history.data?.records ?? []).map((r) => (
              <Cell
                key={r.id}
                to={r.visit_id ? `/patients/${p.id}/visits/${r.visit_id}` : undefined}
                leading={<span className="pf-tooth num">{r.tooth}</span>}
                title={<>{conditionLabel(r.condition)} <span className="muted small">· {r.surface ? SURFACE_LABEL[r.surface] : "Whole"}</span></>}
                sub={[fmtDate(r.recorded_date), r.note].filter(Boolean).join(" · ")}
              />
            ))}
          </div>
        ) : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Date</th><th>Tooth</th><th>Surface</th><th>Condition</th><th>Note</th><th>Visit</th></tr></thead>
            <tbody>
              {(history.data?.records ?? []).map((r) => (
                <tr key={r.id}>
                  <td>{fmtDate(r.recorded_date)}</td>
                  <td><b>{r.tooth}</b></td>
                  <td>{r.surface ? `${r.surface} · ${SURFACE_LABEL[r.surface]}` : "Whole tooth"}</td>
                  <td>{conditionLabel(r.condition)}</td>
                  <td className="small">{r.note ?? ""}</td>
                  <td>{r.visit_id ? <Link to={`/patients/${p.id}/visits/${r.visit_id}`}>{fmtDate(r.visit_date)}</Link> : <span className="muted small">Chart edit</span>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ visits tab

function VisitsTab({ p, visits }: { p: Patient; visits: Visit[] | null }) {
  const nav = useNavigate();
  const phone = useIsPhone();
  if (!visits) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  if (phone && visits.length > 0) {
    return (
      <CellList>
        {visits.map((v) => (
          <Cell
            key={v.id}
            to={`/patients/${p.id}/visits/${v.id}`}
            leading={<span className="pf-tooth"><Icon name="tooth" size={20} /></span>}
            title={fmtDate(v.visit_date)}
            sub={v.procedures.map((x) => `${x.tooth ? `${x.tooth} ` : ""}${x.procedure}`).filter((s) => s.trim()).join(", ") || "—"}
            trailing={<>
              {!!v.files && <span className="muted small"><Icon name="file" size={14} style={{ verticalAlign: -2 }} /> {v.files}</span>}
              {v.fee !== null && <span className="num small">{fmtPeso(v.fee)}</span>}
            </>}
          />
        ))}
      </CellList>
    );
  }
  return (
    <Card flush>
      {visits.length === 0 ? (
        <Empty title="No visits" icon="tooth">
          <div style={{ marginTop: 12 }}><Link className="btn primary" to={`/patients/${p.id}/visit/new`}>New visit</Link></div>
        </Empty>
      ) : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Date</th><th>Procedures</th><th>Fee</th><th>Next recall</th><th>Chart</th><th>Files</th></tr></thead>
          <tbody>
            {visits.map((v) => (
              <tr key={v.id} className="click" onClick={() => nav(`/patients/${p.id}/visits/${v.id}`)}>
                <td><b>{fmtDate(v.visit_date)}</b></td>
                <td>
                  {v.procedures.map((x) => `${x.tooth ? `${x.tooth} ` : ""}${x.procedure}`).filter((s) => s.trim()).join(", ") || <span className="muted">—</span>}
                  {v.notes && <div className="small muted clamp">{v.notes}</div>}
                </td>
                <td>{fmtPeso(v.fee)}</td>
                <td>{fmtDate(v.next_recall_date)}</td>
                <td>{v.chart_changes ? `${v.chart_changes} change${v.chart_changes === 1 ? "" : "s"}` : "—"}</td>
                <td>{v.files || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ files tab

export function FilesTab({ p, visits, visitId }: { p: Patient | { id: number }; visits: Visit[]; visitId?: number }) {
  const { data, reload } = useApi<{ attachments: Attachment[] }>(`/patients/${p.id}/attachments`);
  const [caption, setCaption] = useState("");
  const [visit, setVisit] = useState(visitId ? String(visitId) : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<Attachment | null>(null);
  const owner = useCan()("owner");
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const list = (data?.attachments ?? []).filter((a) => !visitId || a.visit_id === visitId);

  const upload = async () => {
    const files = fileRef.current?.files;
    if (!files?.length) { setErr("Choose a file first."); return; }
    setBusy(true); setErr(null);
    try {
      for (const f of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", f);
        if (caption.trim()) fd.append("caption", caption.trim());
        if (visit) fd.append("visit_id", visit);
        await api.upload(`/patients/${p.id}/attachments`, fd);
      }
      toast(files.length === 1 ? "File uploaded" : `${files.length} files uploaded`);
      setCaption("");
      if (fileRef.current) fileRef.current.value = "";
      reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const remove = async (a: Attachment) => {
    if (!confirm(`Delete ${a.file_name}? This cannot be undone.`)) return;
    try { await api.del(`/patients/attachments/${a.id}`); toast("File deleted"); setView(null); reload(); }
    catch (e) { setErr((e as Error).message); }
  };

  const url = (a: Attachment, download = false) => `/api/patients/attachments/${a.id}/file${download ? "?download=1" : ""}`;
  const isImage = (a: Attachment) => ["image/jpeg", "image/png", "image/gif", "image/webp", "image/bmp"].includes(a.file_type ?? "");

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card title="Upload">
        <div className="stack">
          <div className="grid-3">
            <Field label="Files" hint="Image or PDF. Max 20 MB each.">
              <input ref={fileRef} type="file" multiple accept="image/jpeg,image/png,image/gif,image/webp,image/heic,image/heif,image/bmp,image/tiff,application/pdf,application/dicom,.dcm" className="input" style={{ paddingTop: 7 }} />
            </Field>
            <Field label="Caption"><Input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Panoramic x-ray" /></Field>
            {!visitId && (
              <Field label="Visit">
                <Select value={visit} onChange={(e) => setVisit(e.target.value)}
                  options={[{ value: "", label: "No visit" }, ...visits.map((v) => ({ value: String(v.id), label: fmtDate(v.visit_date) }))]} />
              </Field>
            )}
          </div>
          {err && <Alert tone="error">{err}</Alert>}
          <div><Button variant="primary" busy={busy} onClick={upload}><Icon name="share" size={18} />Upload</Button></div>
        </div>
      </Card>
      {list.length === 0 ? (
        data && <Empty title="No files" icon="file" />
      ) : (
        <div className="thumbs">
          {list.map((a) => (
            <button key={a.id} className="thumb" onClick={() => setView(a)}>
              {isImage(a) ? <img src={url(a)} alt={a.caption ?? a.file_name} loading="lazy" /> : <div className="pdf">{a.file_type === "application/pdf" ? "PDF" : "File"}</div>}
              <div className="cap">
                <b>{a.caption || a.file_name}</b>
                <span className="muted small">{a.visit_date ? `Visit ${fmtDate(a.visit_date)}` : fmtDate(a.created_at)}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      {view && (
        <Modal
          wide
          title={view.caption || view.file_name}
          onClose={() => setView(null)}
          footer={
            <>
              {owner && <Button variant="danger" onClick={() => remove(view)}>Delete</Button>}
              <a className="btn" href={url(view, true)}><Icon name="download" size={18} />Download</a>
              <a className="btn" href={url(view)} target="_blank" rel="noreferrer">Open</a>
            </>
          }
        >
          {isImage(view) ? (
            <img src={url(view)} alt={view.caption ?? view.file_name} className="pf-view-img" />
          ) : view.file_type === "application/pdf" ? (
            <iframe title={view.file_name} src={url(view)} className="pf-view-pdf" />
          ) : (
            <p className="muted">No preview. Use Download.</p>
          )}
          <div className="small muted" style={{ marginTop: 8 }}>
            {view.file_name} · {view.size_bytes ? `${Math.round(view.size_bytes / 1024)} KB` : ""} · uploaded {fmtDateTime(view.created_at)}
          </div>
        </Modal>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ privacy tab

function PrivacyTab({ p }: { p: Patient; onChange: () => void }) {
  const owner = useCan()("owner");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const nav = useNavigate();
  const toast = useToast();
  const name = fullName(p);
  const del = async () => {
    setBusy(true); setErr(null);
    try {
      await api.del(`/patients/${p.id}?confirm=${encodeURIComponent(typed.trim())}`);
      toast("Patient deleted");
      nav("/patients");
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <div className="grid-2" style={{ alignItems: "start" }}>
      <Card title="Consent">
        <Row label="Privacy consent">{p.privacy_consent ? `Given ${fmtDate(p.privacy_consent_date)}` : <span className="red">Not given</span>}</Row>
        <Row label="Email consent">{p.email_unsubscribed_at ? `Unsubscribed ${fmtDate(p.email_unsubscribed_at)}` : p.email_consent ? "Yes" : "No"}</Row>
        <div style={{ marginTop: 12 }}><Link className="btn sm" to={`/patients/${p.id}/edit`}>Change consent</Link></div>
      </Card>
      {owner && <Card title="Patient rights (Data Privacy Act)">
        <div className="stack">
          <p>A patient can ask for a copy of their data or ask you to delete it.</p>
          <div>
            <a className="btn" href={`/api/patients/${p.id}/export`}><Icon name="download" size={18} />Download data (CSV)</a>
          </div>
          <p className="small muted">The CSV does not include x-rays and photos. Download them from the Files tab.</p>
          <hr className="hr" />
          <div><Button variant="danger" onClick={() => setOpen(true)}><Icon name="trash" size={18} />Delete patient</Button></div>
        </div>
      </Card>}
      {open && (
        <Modal
          title="Delete patient for good?"
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="danger" busy={busy} disabled={typed.trim().toLowerCase() !== name.toLowerCase()} onClick={del}>Delete for good</Button>
            </>
          }
        >
          <div className="stack">
            <Alert tone="error">
              This deletes {name}'s profile, medical history, visits, tooth chart, x-rays and photos, appointments, and linked chats and leads. It cannot be undone.
            </Alert>
            <p className="small">If the patient wants a copy, download the data first.</p>
            <Field label={`Type "${name}" to confirm`}><Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></Field>
            {err && <Alert tone="error">{err}</Alert>}
          </div>
        </Modal>
      )}
    </div>
  );
}
