import { useState } from "react";
import { Link, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { fmtDate, fullName } from "../../format";
import { Alert, Badge, Button, Empty, Fab, Field, Icon, Input, Modal, PageHeader, Segmented, Textarea, useApi, useIsPhone, useToast } from "../../ui";
import "../inbox/chat.css";

/** Leads area. Owned by build session E. */
export default function LeadsArea() {
  return (
    <Routes>
      <Route index element={<LeadsBoard />} />
    </Routes>
  );
}

const STAGES = [
  { value: "new", label: "New", color: "var(--blue)" },
  { value: "contacted", label: "Contacted", color: "var(--amber)" },
  { value: "booked", label: "Booked", color: "var(--teal)" },
  { value: "showed", label: "Showed", color: "var(--green)" },
  { value: "lost", label: "Lost", color: "var(--muted)" },
] as const;
type Stage = (typeof STAGES)[number]["value"];

interface Lead {
  id: number;
  name: string | null;
  mobile: string | null;
  email: string | null;
  concern: string | null;
  stage: Stage;
  patient_id: number | null;
  source: string;
  created_at: string;
  conversation_id?: number | null;
  needs_reply?: number | null;
  patient_first_name?: string | null;
  patient_last_name?: string | null;
}

const SOURCE: Record<string, string> = { messenger: "Messenger", sms: "SMS", email: "Email", test_chat: "Test chat", manual: "Manual" };
const SOURCE_ICON: Record<string, string> = { messenger: "messenger", sms: "sms", email: "emails", test_chat: "chatbot", manual: "user" };

function LeadsBoard() {
  const toast = useToast();
  const phone = useIsPhone();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [hideTests, setHideTests] = useState(false);
  const { data, error, reload, setData } = useApi<{ leads: Lead[] }>("/leads");
  const [over, setOver] = useState<Stage | null>(null);
  const [adding, setAdding] = useState(false);
  const openId = Number(params.get("open")) || null;

  const leads = (data?.leads ?? []).filter((l) => {
    if (hideTests && l.source === "test_chat") return false;
    if (!q.trim()) return true;
    const t = q.toLowerCase();
    return [l.name, l.mobile, l.concern].some((v) => v?.toLowerCase().includes(t));
  });

  const move = async (id: number, stage: Stage) => {
    const lead = data?.leads.find((l) => l.id === id);
    if (!lead || lead.stage === stage || !data) return;
    setData({ leads: data.leads.map((l) => (l.id === id ? { ...l, stage } : l)) });
    try {
      await api.patch(`/leads/${id}`, { stage });
    } catch (e) {
      toast((e as Error).message);
      reload();
    }
  };

  return (
    <>
      <PageHeader
        title="Leads"
        sub={phone ? undefined : "Drag a card to change the stage."}
        actions={
          <>
            <Input className="tf-lead-search" type="search" placeholder="Search name, mobile, concern" value={q} onChange={(e) => setQ(e.target.value)} />
            <label className="check small"><input type="checkbox" checked={hideTests} onChange={(e) => setHideTests(e.target.checked)} /> Hide tests</label>
            <Button variant="primary" className="hide-phone" onClick={() => setAdding(true)}><Icon name="plus" size={18} strokeWidth={2.2} />Add lead</Button>
          </>
        }
      />
      {error && <Alert tone="error">{error}</Alert>}
      <div className="tf-board">
        {STAGES.map((s) => {
          const col = leads.filter((l) => l.stage === s.value);
          return (
            <div
              key={s.value}
              className={`tf-col${over === s.value ? " over" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setOver(s.value); }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); move(Number(e.dataTransfer.getData("text/plain")), s.value); }}
            >
              <div className="tf-col-head"><span className="row" style={{ gap: 8 }}><span className="dot" style={{ background: s.color }} />{s.label}</span><Badge>{col.length}</Badge></div>
              {col.map((l) => (
                <button
                  type="button"
                  key={l.id}
                  className="tf-lead"
                  draggable={!phone}
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", String(l.id))}
                  onClick={() => setParams({ open: String(l.id) })}
                >
                  <div className="tf-lead-name">
                    {l.needs_reply ? <span className="dot red" title="Needs reply" aria-label="Needs reply" /> : null}
                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.name || l.mobile || "No name"}</span>
                  </div>
                  {l.name && l.mobile && <div className="tf-lead-sub num">{l.mobile}</div>}
                  {l.concern && <div className="tf-lead-sub">{l.concern}</div>}
                  <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                    <span className="muted small" title={SOURCE[l.source] ?? l.source} style={{ display: "inline-flex" }}><Icon name={SOURCE_ICON[l.source] ?? "user"} size={15} /></span>
                    <span className="muted small">{fmtDate(l.created_at)}</span>
                    {l.source === "test_chat" && <Badge tone="blue">Test</Badge>}
                    {l.patient_id ? <Badge tone="green">Patient</Badge> : null}
                  </div>
                </button>
              ))}
              {col.length === 0 && <div className="muted small" style={{ textAlign: "center", padding: 16 }}>None</div>}
            </div>
          );
        })}
      </div>
      {data && leads.length === 0 && q.trim() && <Empty title="No leads found" icon="search" />}
      <Fab label="Add lead" onClick={() => setAdding(true)} />
      {openId && <LeadModal id={openId} onClose={() => setParams({})} onChange={reload} />}
      {adding && <AddLead onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); reload(); setParams({ open: String(id) }); }} />}
    </>
  );
}

interface LeadDetail {
  lead: Lead;
  conversation: { id: number; needs_reply: number; bot_paused: number } | null;
  patient: { id: number; first_name: string; last_name: string; mobile: string | null } | null;
  matches: { id: number; first_name: string; last_name: string; mobile: string | null }[];
}

function LeadModal({ id, onClose, onChange }: { id: number; onClose: () => void; onChange: () => void }) {
  const { data, error, setData } = useApi<LeadDetail>(`/leads/${id}`);
  if (error) return <Modal title="Lead" onClose={onClose}><Alert tone="error">{error}</Alert></Modal>;
  if (!data) return <Modal title="Lead" onClose={onClose}><div className="muted"><span className="spinner" aria-label="Loading" /></div></Modal>;
  return <LeadForm key={data.lead.id} detail={data} onClose={onClose} onChange={(d) => { setData(d); onChange(); }} />;
}

function LeadForm({ detail, onClose, onChange }: { detail: LeadDetail; onClose: () => void; onChange: (d: LeadDetail) => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const { lead, conversation, patient, matches } = detail;
  const [f, setF] = useState({ name: lead.name ?? "", mobile: lead.mobile ?? "", email: lead.email ?? "", concern: lead.concern ?? "", stage: lead.stage });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setErr(null);
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  };
  const save = () => run("save", async () => {
    await api.patch(`/leads/${lead.id}`, f);
    onChange(await api.get<LeadDetail>(`/leads/${lead.id}`));
    toast("Lead saved.");
    onClose();
  });
  const convert = (patientId?: number) => run(patientId ? `link-${patientId}` : "convert", async () => {
    await api.patch(`/leads/${lead.id}`, f);
    const r = await api.post<{ patient_id: number }>(`/leads/${lead.id}/convert`, patientId ? { patient_id: patientId } : {});
    onChange(await api.get<LeadDetail>(`/leads/${lead.id}`));
    toast(patientId ? "Lead linked to patient." : "Patient created.");
    nav(`/patients/${r.patient_id}`);
  });
  const remove = () => run("delete", async () => {
    if (!confirm("Delete this lead? The chat stays in the inbox.")) return;
    await api.del(`/leads/${lead.id}`);
    onChange(detail);
    onClose();
  });

  return (
    <Modal
      title={lead.name || "Lead"}
      onClose={onClose}
      footer={
        <>
          <Button variant="danger" busy={busy === "delete"} onClick={remove} style={{ marginRight: "auto" }}>Delete</Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy === "save"} onClick={save}>Save</Button>
        </>
      }
    >
      <div className="stack">
        <div className="row wrap" style={{ gap: 8 }}>
          <Badge><Icon name={SOURCE_ICON[lead.source] ?? "user"} size={14} />{SOURCE[lead.source] ?? lead.source}</Badge>
          <span className="muted small">{fmtDate(lead.created_at)}</span>
          {conversation?.needs_reply ? <Badge tone="red">Needs reply</Badge> : null}
          {conversation && <Link className="btn sm" to={`/inbox/${conversation.id}`} style={{ marginLeft: "auto" }}><Icon name="inbox" size={16} />Chat</Link>}
        </div>
        <Field label="Stage">
          <div className="tf-stage-pick">
            <Segmented<Stage> full value={f.stage} onChange={(v) => setF({ ...f, stage: v })} options={STAGES.map((s) => ({ value: s.value, label: s.label }))} />
          </div>
        </Field>
        <div className="grid-2">
          <Field label="Name"><Input value={f.name} onChange={set("name")} /></Field>
          <Field label="Mobile"><Input value={f.mobile} onChange={set("mobile")} placeholder="09XX XXX XXXX" type="tel" /></Field>
        </div>
        <Field label="Email"><Input value={f.email} onChange={set("email")} type="email" /></Field>
        <Field label="Concern"><Textarea value={f.concern} onChange={set("concern")} style={{ minHeight: 60 }} /></Field>
        {err && <Alert tone="error">{err}</Alert>}
        <div className="card" style={{ background: "var(--surface-2)", boxShadow: "none" }}>
          {patient ? (
            <div className="row between">
              <span>Patient: <strong>{fullName(patient)}</strong></span>
              <Button size="sm" onClick={() => nav(`/patients/${patient.id}`)}><Icon name="user" size={16} />Open</Button>
            </div>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              <div className="row between">
                <span className="small">Make the lead a patient before you book.</span>
                <Button size="sm" variant="primary" busy={busy === "convert"} onClick={() => convert()}><Icon name="plus" size={16} />Add patient</Button>
              </div>
              {matches.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  <span className="small"><strong>Same patient?</strong></span>
                  {matches.map((m) => (
                    <div key={m.id} className="row between">
                      <span className="small">{fullName(m)} {m.mobile && <span className="muted">· {m.mobile}</span>}</span>
                      <Button size="sm" busy={busy === `link-${m.id}`} onClick={() => convert(m.id)}>Link</Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function AddLead({ onClose, onSaved }: { onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ name: "", mobile: "", email: "", concern: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post<{ lead: { id: number } }>("/leads", { ...f, source: "manual" });
      onSaved(r.lead.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Add lead"
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>Add lead</Button></>}
    >
      <div className="stack">
        <div className="grid-2">
          <Field label="Name"><Input value={f.name} onChange={set("name")} autoFocus /></Field>
          <Field label="Mobile"><Input value={f.mobile} onChange={set("mobile")} placeholder="09XX XXX XXXX" type="tel" /></Field>
        </div>
        <Field label="Email"><Input value={f.email} onChange={set("email")} type="email" /></Field>
        <Field label="Concern"><Textarea value={f.concern} onChange={set("concern")} style={{ minHeight: 60 }} /></Field>
        {err && <Alert tone="error">{err}</Alert>}
      </div>
    </Modal>
  );
}
