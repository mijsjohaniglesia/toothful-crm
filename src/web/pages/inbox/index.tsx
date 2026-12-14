import { useCan } from "../../access";
import { useEffect, useState } from "react";
import { Link, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { api } from "../../api";
import { fmtDateTime } from "../../format";
import {
  Alert, Avatar, Badge, Button, Card, Checkbox, Empty, Fab, Field, Icon, Input, Modal, PageHeader, PatientPicker, Select, Tabs, Textarea,
  useApi, useIsPhone, useToast, type PatientLite,
} from "../../ui";
import { CHANNEL_LABEL, HANDOFF_LABEL, MessageList, convTitle, showAddress, type Channel, type ThreadData } from "./Thread";

/** One inbox for Messenger, SMS and email. */
export default function InboxArea() {
  return (
    <Routes>
      <Route index element={<Inbox />} />
      <Route path=":id" element={<Inbox />} />
    </Routes>
  );
}

interface ConvRow {
  id: number;
  messenger_id: string;
  display_name: string | null;
  lead_id: number | null;
  patient_id: number | null;
  bot_paused: number;
  needs_reply: number;
  handoff_reason: string | null;
  last_message_at: string | null;
  lead_name: string | null;
  lead_stage: string | null;
  patient_first_name: string | null;
  patient_last_name: string | null;
  last_text: string | null;
  last_sender: string | null;
  is_test: boolean;
  channel: Channel;
  address: string | null;
  has_draft: number;
}

type Filter = "all" | Channel;
const CHANNEL_ICON: Record<Channel, string> = { messenger: "messenger", sms: "sms", email: "emails" };
const CHANNEL_COLOR: Record<Channel, string> = { messenger: "var(--blue)", sms: "var(--teal-strong)", email: "var(--muted)" };

/** Short time for list rows: time today, else date. */
function when(iso: string | null): string {
  if (!iso) return "";
  const tz = { timeZone: "Asia/Manila" } as const;
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-CA", tz);
  if (day === new Date().toLocaleDateString("en-CA", tz)) return d.toLocaleTimeString("en-PH", { ...tz, hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString("en-PH", { ...tz, month: "short", day: "numeric" });
}

function ChannelIcon({ channel, size = 16 }: { channel: Channel; size?: number }) {
  return <span style={{ color: CHANNEL_COLOR[channel], display: "inline-flex" }} title={CHANNEL_LABEL[channel]}><Icon name={CHANNEL_ICON[channel]} size={size} /></span>;
}

function Inbox() {
  const { id } = useParams();
  const nav = useNavigate();
  const phone = useIsPhone();
  const [tests, setTests] = useState(() => localStorage.getItem("tf-inbox-tests") === "1");
  const [filter, setFilter] = useState<Filter>(() => (localStorage.getItem("tf-inbox-filter") as Filter) || "all");
  const [composing, setComposing] = useState(false);
  const qs = new URLSearchParams();
  if (tests) qs.set("tests", "1");
  if (filter !== "all") qs.set("channel", filter);
  const owner = useCan()("owner");
  const list = useApi<{ conversations: ConvRow[] }>(`/chatbot/conversations${qs.size ? `?${qs}` : ""}`);
  useEffect(() => {
    const t = setInterval(list.reload, 15_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tests, filter]);
  const convs = list.data?.conversations ?? [];
  const needs = convs.filter((c) => c.needs_reply).length;
  const pickFilter = (f: Filter) => { setFilter(f); localStorage.setItem("tf-inbox-filter", f); };

  // Phone: the open thread fills the screen. The list comes back with the back button.
  if (phone && id) {
    return <ThreadView key={id} id={Number(id)} onChange={list.reload} phone />;
  }

  const listCard = (
    <div className="tf-list">
      {!list.loading && convs.length === 0 && (
        <Empty title="No messages" icon="inbox">
          {owner && <Link to="/chatbot" className="small">Test the chatbot</Link>}
        </Empty>
      )}
      {convs.map((c) => (
        <Link key={c.id} to={`/inbox/${c.id}`} className={`tf-conv${String(c.id) === id ? " active" : ""}${c.needs_reply ? " unread" : ""}`}>
          <span className="tf-conv-av">
            <Avatar name={convTitle(c)} size={44} />
            <span className="tf-conv-ch"><ChannelIcon channel={c.channel} size={13} /></span>
          </span>
          <span className="tf-conv-main">
            <span className="tf-name">
              <span className="tf-name-text">{convTitle(c)}</span>
              <span className="tf-time num">{when(c.last_message_at)}</span>
            </span>
            <span className="tf-preview-row">
              <span className="tf-preview">
                {c.last_sender === "bot" ? "Bot: " : c.last_sender === "dentist" ? "You: " : ""}{c.last_text ?? ""}
              </span>
              {c.needs_reply ? <span className="tf-unread" aria-label="Needs reply" title="Needs reply" /> : null}
            </span>
            {(c.has_draft || c.bot_paused || c.is_test) ? (
              <span className="tf-meta">
                {c.has_draft ? <Badge tone="green">Draft</Badge> : null}
                {c.bot_paused ? <Badge tone="amber">Bot paused</Badge> : null}
                {c.is_test && <Badge tone="blue">Test</Badge>}
              </span>
            ) : null}
          </span>
        </Link>
      ))}
    </div>
  );

  return (
    <>
      <PageHeader
        title="Inbox"
        sub={needs ? <span className="row" style={{ gap: 6 }}><span className="dot red" />{needs} need reply</span> : undefined}
        actions={
          <div className="row" style={{ gap: 12 }}>
            <Checkbox label="Test chats" checked={tests} onChange={(v) => { setTests(v); localStorage.setItem("tf-inbox-tests", v ? "1" : "0"); }} />
            <Button variant="primary" className="hide-phone" onClick={() => setComposing(true)}><Icon name="plus" size={18} strokeWidth={2.2} />New message</Button>
          </div>
        }
      />
      <Tabs<Filter>
        value={filter}
        onChange={pickFilter}
        tabs={[
          { value: "all", label: "All" },
          { value: "messenger", label: "Messenger" },
          { value: "sms", label: "SMS" },
          { value: "email", label: "Email" },
        ]}
      />
      {list.error && <Alert tone="error">{list.error}</Alert>}
      {phone ? (
        <div className="cell-list">{listCard}</div>
      ) : (
        <div className="tf-inbox">
          <Card flush>{listCard}</Card>
          {id ? <ThreadView key={id} id={Number(id)} onChange={list.reload} /> : (
            <Card><Empty title="Select a conversation" icon="inbox" /></Card>
          )}
        </div>
      )}
      <Fab label="New message" onClick={() => setComposing(true)} />
      {composing && (
        <NewMessage
          onClose={() => setComposing(false)}
          onSent={(convId) => { setComposing(false); list.reload(); nav(`/inbox/${convId}`); }}
        />
      )}
    </>
  );
}

function sentToast(channel: Channel, status: string | undefined): string {
  if (status === "mocked") return `Saved. Not sent (${CHANNEL_LABEL[channel]} is in test mode).`;
  return channel === "email" ? "Email sent." : channel === "sms" ? "SMS sent." : "Reply sent.";
}

function ThreadView({ id, onChange, phone = false }: { id: number; onChange: () => void; phone?: boolean }) {
  const toast = useToast();
  const nav = useNavigate();
  const { data, error, reload, setData } = useApi<ThreadData>(`/chatbot/conversations/${id}`);
  const [text, setText] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [fromDraft, setFromDraft] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const t = setInterval(reload, 10_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const back = phone ? (
    <Link to="/inbox" className="tf-back" aria-label="Inbox"><Icon name="back" size={24} strokeWidth={2.2} /></Link>
  ) : null;
  if (error || !data) {
    const body = error ? <Alert tone="error">{error}</Alert> : <div className="muted"><span className="spinner" aria-label="Loading" /></div>;
    return phone ? <div className="tf-pthread"><div className="tf-phone-head">{back}</div><div style={{ padding: 16 }}>{body}</div></div> : <Card>{body}</Card>;
  }
  const c = data.conversation;
  const subj = subject ?? data.reply_subject ?? "";

  const act = async (what: "reply" | "resume" | "pause" | "done" | "discard-draft", body: Record<string, unknown> = {}) => {
    setBusy(what); setErr(null);
    try {
      const d = await api.post<ThreadData & { sent?: string }>(`/chatbot/conversations/${id}/${what}`, body);
      setData(d);
      onChange();
      if (what === "reply") {
        setText(""); setSubject(null); setFromDraft(false);
        toast(sentToast(c.channel, d.sent));
      }
      if (what === "resume") toast("Bot is on for this conversation.");
      if (what === "pause") toast("Bot paused for this conversation.");
      if (what === "discard-draft") toast("Draft removed.");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const reply = (t: string, draft: boolean) => act("reply", { text: t, from_draft: draft, ...(c.channel === "email" ? { subject: subj } : {}) });
  const contact = showAddress(c) ?? c.lead_mobile ?? null;
  const smsCount = c.channel === "sms" && text ? Math.ceil(text.length / 153) : 0;
  const handoff = c.handoff_reason ? HANDOFF_LABEL[c.handoff_reason] ?? c.handoff_reason : null;
  const sendLabel = c.channel === "email" ? "Send email" : c.channel === "sms" ? "Send SMS" : "Send reply";

  const hint = [
    c.channel === "messenger" && data.window.closes_at ? `Reply until ${fmtDateTime(data.window.closes_at)}.` : "",
    c.channel === "sms" && smsCount ? `${text.length} characters · ${smsCount} text${smsCount > 1 ? "s" : ""}.` : "",
    c.channel === "email" ? `To ${c.address}.` : "",
    c.bot_paused || fromDraft ? "" : "Your reply pauses the bot.",
  ].filter(Boolean).join(" ");

  const iconActions = (
    <div className="tf-actions">
      {c.patient_id ? (
        <button type="button" className="tf-act" aria-label="Open patient" title="Open patient" onClick={() => nav(`/patients/${c.patient_id}`)}><Icon name="user" size={20} /><span className="tf-act-label">Patient</span></button>
      ) : c.lead_id ? (
        <button type="button" className="tf-act" aria-label="Open lead" title="Open lead" onClick={() => nav(`/leads?open=${c.lead_id}`)}><Icon name="leads" size={20} /><span className="tf-act-label">Lead</span></button>
      ) : null}
      {c.needs_reply && !c.bot_paused ? (
        <button type="button" className="tf-act" aria-label="Mark done" title="Mark done" disabled={busy === "done"} onClick={() => act("done")}><Icon name="check" size={20} strokeWidth={2.2} /><span className="tf-act-label">Done</span></button>
      ) : null}
      <button
        type="button"
        className={`tf-act${c.bot_paused ? " paused" : " on"}`}
        aria-label={c.bot_paused ? "Resume bot" : "Pause bot"}
        title={c.bot_paused ? "Resume bot" : "Pause bot"}
        disabled={busy === "resume" || busy === "pause"}
        onClick={() => act(c.bot_paused ? "resume" : "pause")}
      >
        <Icon name="chatbot" size={20} />
        <span className="tf-act-label">{c.bot_paused ? "Resume bot" : "Pause bot"}</span>
      </button>
    </div>
  );

  const composer = (
    <div className="tf-composer">
      {c.bot_paused && c.paused_at ? (
        <div className="muted small">Bot paused. It turns on again {fmtDateTime(new Date(Date.parse(c.paused_at) + 86_400_000).toISOString())}.</div>
      ) : null}
      {c.draft_text && !fromDraft && data.window.open && (
        <div className="tf-draft">
          <strong className="small">Bot draft. Check it, then send.</strong>
          <div style={{ whiteSpace: "pre-wrap" }}>{c.draft_text}</div>
          <div className="row wrap" style={{ gap: 8 }}>
            <Button size="sm" variant="primary" busy={busy === "reply"} onClick={() => reply(c.draft_text!, true)}><Icon name="send" size={16} />Send</Button>
            <Button size="sm" onClick={() => { setText(c.draft_text!); setFromDraft(true); }}><Icon name="edit" size={16} />Edit</Button>
            <Button size="sm" variant="ghost" busy={busy === "discard-draft"} onClick={() => act("discard-draft")}>Discard</Button>
          </div>
        </div>
      )}
      {!data.window.open ? (
        <Alert tone="warn">
          Messenger does not allow replies more than 24 hours after the patient's last message.
          Send an SMS or call the patient{c.lead_mobile ? ` at ${c.lead_mobile}` : ""}.
        </Alert>
      ) : (
        <>
          {err && <Alert tone="error">{err}</Alert>}
          {c.channel === "email" && (
            <Input value={subj} placeholder="Subject" onChange={(e) => setSubject(e.target.value)} />
          )}
          {phone ? (
            <>
              <div className="tf-compose-row">
                <Textarea
                  value={text}
                  rows={1}
                  placeholder={c.channel === "email" ? "Email" : c.channel === "sms" ? "Text message" : "Reply"}
                  onChange={(e) => setText(e.target.value)}
                />
                <button
                  type="button"
                  className="tf-send"
                  aria-label={sendLabel}
                  disabled={!text.trim() || busy === "reply"}
                  onClick={() => reply(text, fromDraft)}
                >
                  {busy === "reply" ? <span className="spinner" /> : <Icon name="send" size={20} strokeWidth={2.1} />}
                </button>
              </div>
              {hint && <div className="muted small">{hint}</div>}
            </>
          ) : (
            <>
              <Textarea
                value={text}
                placeholder={`Type your ${c.channel === "email" ? "email" : c.channel === "sms" ? "text message" : "reply"}. Ctrl+Enter sends.`}
                style={{ minHeight: c.channel === "email" ? 120 : 70 }}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim()) reply(text, fromDraft); }}
              />
              <div className="row between">
                <span className="muted small">{hint}</span>
                <Button variant="primary" busy={busy === "reply"} disabled={!text.trim()} onClick={() => reply(text, fromDraft)}>
                  <Icon name="send" size={17} />{sendLabel}
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );

  const status = (
    <>
      {c.needs_reply ? <Badge tone="red">Needs reply</Badge> : null}
      {c.bot_paused ? <Badge tone="amber">Bot paused{handoff ? ` · ${handoff}` : ""}</Badge> : <Badge tone="green">Bot on</Badge>}
      {c.is_test && <Badge tone="blue">Test</Badge>}
    </>
  );

  if (phone) {
    return (
      <div className="tf-pthread">
        <div className="tf-phone-head">
          {back}
          <span className="tf-phone-who">
            <span className="tf-phone-name"><ChannelIcon channel={c.channel} size={16} />{convTitle(c)}</span>
            <span className="tf-phone-sub">{contact ?? CHANNEL_LABEL[c.channel]}{c.lead_concern ? ` · ${c.lead_concern}` : ""}</span>
          </span>
          {iconActions}
        </div>
        <div className="tf-phone-status">{status}</div>
        <MessageList messages={data.messages} />
        {composer}
      </div>
    );
  }

  return (
    <Card flush>
      <div className="tf-thread" style={{ height: "100%" }}>
        <div className="tf-thread-head">
          <div style={{ minWidth: 0 }}>
            <h2 className="row" style={{ gap: 8 }}><ChannelIcon channel={c.channel} size={20} />{convTitle(c)}</h2>
            <div className="muted small" style={{ marginTop: 3 }}>
              {contact ?? "No mobile"}{c.lead_concern ? ` · ${c.lead_concern}` : ""}
            </div>
            <div className="row wrap" style={{ marginTop: 6, gap: 6 }}>{status}</div>
          </div>
          {iconActions}
        </div>
        <MessageList messages={data.messages} />
        {composer}
      </div>
    </Card>
  );
}

/** Start an SMS or email to a patient or any number/address. Messenger can only be started by the patient. */
function NewMessage({ onClose, onSent }: { onClose: () => void; onSent: (convId: number) => void }) {
  const toast = useToast();
  const [channel, setChannel] = useState<"sms" | "email">("sms");
  const [patient, setPatient] = useState<PatientLite | null>(null);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const pick = (p: PatientLite | null) => {
    setPatient(p);
    if (p) setTo((channel === "sms" ? p.mobile : p.email) ?? "");
  };
  const switchChannel = (ch: "sms" | "email") => {
    setChannel(ch);
    setTo(patient ? ((ch === "sms" ? patient.mobile : patient.email) ?? "") : "");
  };
  const send = async () => {
    setBusy(true); setErr(null);
    try {
      const d = await api.post<ThreadData & { sent?: string }>("/chatbot/conversations", {
        channel, to, text, subject: channel === "email" ? subject : undefined,
        patient_id: patient?.id, name: patient ? `${patient.first_name} ${patient.last_name}`.trim() : undefined,
      });
      toast(sentToast(channel, d.sent));
      onSent(d.conversation.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New message"
      onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!to.trim() || !text.trim()} onClick={send}>Send</Button></>}
    >
      <div className="stack">
        {err && <Alert tone="error">{err}</Alert>}
        <Field label="Send by">
          <Select value={channel} onChange={(e) => switchChannel(e.target.value as "sms" | "email")}
            options={[{ value: "sms", label: "SMS" }, { value: "email", label: "Email" }]} />
        </Field>
        <Field label="Patient (optional)"><PatientPicker value={patient} onChange={pick} /></Field>
        <Field label={channel === "sms" ? "Mobile number" : "Email address"}>
          <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder={channel === "sms" ? "0917 123 4567" : "name@email.com"} />
        </Field>
        {channel === "email" && <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>}
        <Field label="Message" hint={channel === "sms" && text ? `${text.length} characters · ${Math.ceil(text.length / 153)} text(s)` : undefined}>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} style={{ minHeight: 120 }} />
        </Field>
        <p className="muted small">Messenger: the patient must send the first message.</p>
      </div>
    </Modal>
  );
}
