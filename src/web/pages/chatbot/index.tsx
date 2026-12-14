import { useEffect, useState } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { api } from "../../api";
import { Alert, Badge, Button, Card, Field, Icon, Input, PageHeader, Segmented, Textarea, useApi, useToast } from "../../ui";
import { CHANNEL_LABEL, HANDOFF_LABEL, MessageList, convTitle, type Channel, type ThreadData } from "../inbox/Thread";
import "./chatbot.css";

/** Chatbot area. Owned by build session E. */
export default function ChatbotArea() {
  return (
    <Routes>
      <Route index element={<ChatbotPage />} />
    </Routes>
  );
}

interface Config {
  bot_prompt: string;
  bot_faq: string;
  openai_model: string;
  default_prompt: string;
  default_faq: string;
  openai_configured: boolean;
  meta_configured: boolean;
  sms_configured: boolean;
  email_configured: boolean;
  email_inbound: boolean;
  bot_channels: BotChannels;
  clinic: { name: string; address: string; phone: string };
}

type BotMode = "auto" | "draft" | "off";
type BotChannels = Record<Channel, { mode: BotMode; note: string }>;
const CHANNELS: Channel[] = ["messenger", "sms", "email"];
const MODE_OPTIONS: { value: BotMode; label: string; icon: string }[] = [
  { value: "auto", label: "Auto", icon: "chatbot" },
  { value: "draft", label: "Draft", icon: "edit" },
  { value: "off", label: "Off", icon: "close" },
];
const CHANNEL_ICON: Record<Channel, string> = { messenger: "messenger", sms: "sms", email: "emails" };
const NOTE_HINT: Record<Channel, string> = {
  messenger: "Example: Use Taglish if the patient does. Mention our Facebook promos.",
  sms: "Example: Keep it to one text. Sign off with \"- Smile Dental\".",
  email: "Example: Start with \"Hi <name>,\" and end with \"Warm regards, Smile Dental team\".",
};

function ChatbotPage() {
  const { data, error, reload } = useApi<Config>("/chatbot/config");
  return (
    <>
      <PageHeader title="Chatbot" />
      {error && <Alert tone="error">{error}</Alert>}
      {data && (
        <div className="tf-bot-grid">
          <ConfigForm cfg={data} onSaved={reload} />
          <TestChat cfg={data} />
        </div>
      )}
    </>
  );
}

function StatusBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <Badge tone={ok ? "green" : "amber"}>
      <Icon name={ok ? "check" : "alert"} size={14} strokeWidth={2.2} />{label}
    </Badge>
  );
}

function ConfigForm({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const toast = useToast();
  const [prompt, setPrompt] = useState(cfg.bot_prompt);
  const [faq, setFaq] = useState(cfg.bot_faq);
  const [model, setModel] = useState(cfg.openai_model);
  const [channels, setChannels] = useState<BotChannels>(cfg.bot_channels);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = prompt !== cfg.bot_prompt || faq !== cfg.bot_faq || model !== cfg.openai_model
    || JSON.stringify(channels) !== JSON.stringify(cfg.bot_channels);
  const setCh = (ch: Channel, patch: Partial<BotChannels[Channel]>) => setChannels({ ...channels, [ch]: { ...channels[ch], ...patch } });
  const missing = [!cfg.clinic.name && "clinic name", !cfg.clinic.address && "address", !cfg.clinic.phone && "phone"].filter(Boolean);

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api.put("/chatbot/config", { bot_prompt: prompt, bot_faq: faq, openai_model: model, bot_channels: channels });
      toast("Chatbot saved.");
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card title="Status">
        <div className="stack" style={{ gap: 8 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            <StatusBadge ok={cfg.openai_configured} label={cfg.openai_configured ? "OpenAI" : "OpenAI: test mode"} />
            <StatusBadge ok={cfg.meta_configured} label="Facebook" />
            <StatusBadge ok={cfg.sms_configured} label="SMS" />
            <StatusBadge ok={cfg.email_configured} label="Email" />
            {cfg.email_configured && !cfg.email_inbound && <StatusBadge ok={false} label="Email replies" />}
          </div>
          {!cfg.openai_configured && (
            <p className="muted small">No key: the bot uses test replies. Add the key in <Link to="/settings">Settings</Link>.</p>
          )}
          {missing.length > 0 && (
            <Alert tone="warn">The bot cannot give your {missing.join(", ")}. Add them in <Link to="/settings">Settings</Link>.</Alert>
          )}
          <p className="muted small">The bot does not book. It tells the patient that you confirm the time.</p>
        </div>
      </Card>
      <Card title="Channels">
        <p className="muted small" style={{ marginBottom: 12 }}>
          Auto: the bot replies. Draft: you approve each reply. Off: you reply.
        </p>
        <div className="stack" style={{ gap: 16 }}>
          {CHANNELS.map((ch) => (
            <div key={ch} className="stack" style={{ gap: 8 }}>
              <div className="tf-channel-row">
                <span className="tf-channel-name">
                  <span className={`tf-channel-ico${channels[ch].mode === "off" ? " off" : ""}`}><Icon name={CHANNEL_ICON[ch]} size={19} /></span>
                  {CHANNEL_LABEL[ch]}
                </span>
                <Segmented<BotMode> value={channels[ch].mode} onChange={(m) => setCh(ch, { mode: m })} options={MODE_OPTIONS} />
              </div>
              {channels[ch].mode !== "off" && (
                <Textarea
                  value={channels[ch].note}
                  placeholder={NOTE_HINT[ch]}
                  aria-label={`${CHANNEL_LABEL[ch]}: extra instructions`}
                  onChange={(e) => setCh(ch, { note: e.target.value })}
                  style={{ minHeight: 56, fontSize: 14 }}
                />
              )}
            </div>
          ))}
        </div>
      </Card>
      <Card
        title="Bot prompt"
        actions={prompt !== cfg.default_prompt && <Button size="sm" variant="ghost" onClick={() => setPrompt(cfg.default_prompt)}>Reset</Button>}
      >
        <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} style={{ minHeight: 260, fontSize: 15 }} />
      </Card>
      <Card
        title="Clinic FAQ"
        actions={faq !== cfg.default_faq && <Button size="sm" variant="ghost" onClick={() => setFaq(cfg.default_faq)}>Reset</Button>}
      >
        <p className="muted small" style={{ marginBottom: 10 }}>
          Fill in every ₱___. If a price is blank, the bot passes the question to you.
        </p>
        <Textarea value={faq} onChange={(e) => setFaq(e.target.value)} style={{ minHeight: 260, fontSize: 15 }} />
      </Card>
      <Card title="Model">
        <Field label="OpenAI model" hint="Default: gpt-4.1-mini (low cost).">
          <Input value={model} onChange={(e) => setModel(e.target.value)} />
        </Field>
      </Card>
      {err && <Alert tone="error">{err}</Alert>}
      <div className="row wrap">
        <Button variant="primary" busy={busy} disabled={!dirty} onClick={save}>Save</Button>
        {dirty && <span className="muted small">Not saved. Test chat uses the saved version.</span>}
      </div>
    </div>
  );
}

function TestChat({ cfg }: { cfg: Config }) {
  const toast = useToast();
  const [convId, setConvId] = useState<number | null>(() => Number(sessionStorage.getItem("tf-test-conv")) || null);
  const [thread, setThread] = useState<ThreadData | null>(null);
  const [text, setText] = useState("");
  const [channel, setChannel] = useState<Channel>("messenger");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!convId) { setThread(null); return; }
    sessionStorage.setItem("tf-test-conv", String(convId));
    api.get<ThreadData>(`/chatbot/conversations/${convId}`).then(setThread).catch(() => { setConvId(null); sessionStorage.removeItem("tf-test-conv"); });
  }, [convId]);

  const send = async () => {
    if (!text.trim()) return;
    setBusy(true); setErr(null);
    try {
      const d = await api.post<ThreadData & { handoff?: string }>("/chatbot/test", { conversation_id: convId, text, channel });
      setThread(d);
      setConvId(d.conversation.id);
      setText("");
      if (d.handoff) toast("Handoff: bot paused, alert sent to you.");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const newChat = () => { setConvId(null); sessionStorage.removeItem("tf-test-conv"); setThread(null); setErr(null); };
  const clearAll = async () => {
    if (!confirm("Delete all test chats and the test leads they made?")) return;
    await api.del("/chatbot/test");
    newChat();
    toast("Test chats deleted.");
  };

  const c = thread?.conversation;
  return (
    <div className="tf-testchat">
      <Card
        flush
        title={<h2>Test chat</h2>}
        actions={<>
          <Button size="sm" onClick={newChat}><Icon name="plus" size={16} /> New</Button>
          <Button size="sm" variant="ghost" onClick={clearAll} aria-label="Delete test chats"><Icon name="trash" size={16} /> Delete</Button>
        </>}
      >
        <div className="tf-thread">
          <div style={{ padding: "0 16px 10px", borderBottom: "1px solid var(--hair)" }} className="stack">
            <p className="muted small">
              Chat as a patient{cfg.openai_configured ? "" : " (test mode)"}. The bot makes a test lead. It sends nothing to patients.
            </p>
            {!c && (
              <Segmented<Channel> full value={channel} onChange={setChannel}
                options={CHANNELS.map((ch) => ({ value: ch, label: CHANNEL_LABEL[ch], icon: CHANNEL_ICON[ch] }))} />
            )}
            {c && (
              <div className="row wrap" style={{ gap: 6 }}>
                <Badge tone="blue">{CHANNEL_LABEL[c.channel]}</Badge>
                {c.bot_paused
                  ? <Badge tone="amber">Bot paused · {HANDOFF_LABEL[c.handoff_reason ?? ""] ?? "by you"}</Badge>
                  : <Badge tone="green">Bot on</Badge>}
                {c.lead_id ? (
                  <Badge tone="teal">Lead: {[c.lead_name, c.lead_mobile, c.lead_concern].filter(Boolean).join(" · ") || "started"}</Badge>
                ) : <Badge>No lead yet</Badge>}
                <Link className="small" to={`/inbox/${c.id}`}>Inbox</Link>
                {c.lead_id && <Link className="small" to={`/leads?open=${c.lead_id}`}>Lead</Link>}
              </div>
            )}
          </div>
          <MessageList messages={thread?.messages ?? []} emptyText={'Ask about prices. Write "it hurts" to test a handoff.'} />
          {c?.draft_text && (
            <div style={{ padding: "8px 16px" }}>
              <Alert tone="info"><strong>Draft. Approve it in the inbox:</strong><div style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{c.draft_text}</div></Alert>
            </div>
          )}
          <div className="tf-composer">
            {err && <Alert tone="error">{err}</Alert>}
            {c?.bot_paused ? (
              <div className="muted small">
                Bot paused in {c ? convTitle(c) : "this chat"}. Reply or resume it in the <Link to={`/inbox/${c.id}`}>inbox</Link>, or start a new chat.
              </div>
            ) : null}
            <div className="row">
              <Input
                value={text}
                placeholder="Message"
                aria-label="Message as the patient"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") send(); }}
              />
              <Button variant="primary" busy={busy} disabled={!text.trim()} onClick={send} aria-label="Send"><Icon name="send" size={18} /></Button>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
