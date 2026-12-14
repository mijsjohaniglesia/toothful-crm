import { useState } from "react";
import { api } from "../../api";
import { fmtDateTime } from "../../format";
import { Alert, Badge, Button, Cell, CellList, Icon, Modal, Switch, useApi, useToast } from "../../ui";
import { AUTOMATION_ICONS, TemplateEditor } from "./shared";

interface Template {
  automation: string; label: string; when: string; subject: string; body: string; enabled: boolean;
  updated_at: string; last_sent_at: string | null; total_sent: number; is_default: boolean;
}

/** Text for screen readers only. */
const HIDDEN = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" } as const;

export default function Automations() {
  const { data, error, reload, setData } = useApi<{ templates: Template[] }>("/emails/templates");
  const toast = useToast();
  const [editing, setEditing] = useState<Template | null>(null);

  const toggle = async (t: Template) => {
    const enabled = !t.enabled;
    setData((d) => d && { templates: d.templates.map((x) => (x.automation === t.automation ? { ...x, enabled } : x)) });
    try {
      await api.put(`/emails/templates/${t.automation}`, { enabled });
      toast(`${t.label} is ${enabled ? "on" : "off"}`);
    } catch (e) {
      toast((e as Error).message);
      reload();
    }
  };

  if (error) return <Alert tone="error">{error}</Alert>;
  if (!data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  const list = data.templates.filter((t) => t.automation !== "promo");
  return (
    <>
      <CellList>
        {list.map((t) => (
          <Cell
            key={t.automation}
            chevron={false}
            leading={
              <span style={{
                width: 38, height: 38, borderRadius: 11, display: "flex", alignItems: "center", justifyContent: "center",
                background: t.enabled ? "var(--teal-soft)" : "var(--surface-2)", color: t.enabled ? "var(--teal-strong)" : "var(--muted)",
              }}>
                <Icon name={AUTOMATION_ICONS[t.automation] ?? "emails"} size={20} />
              </span>
            }
            title={<span className="row" style={{ gap: 8 }}><span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{t.label}</span>{!t.is_default && <Badge tone="blue">Edited</Badge>}</span>}
            sub={<>{t.when}<span className="hide-phone"> · Last: {t.last_sent_at ? fmtDateTime(t.last_sent_at) : "never"}</span></>}
            trailing={
              <>
                <button type="button" className="icon-btn" style={{ width: 40, height: 40 }} aria-label={`Edit ${t.label}`} onClick={() => setEditing(t)}>
                  <Icon name="edit" size={18} />
                </button>
                <label style={{ display: "flex" }}>
                  <span style={HIDDEN}>{t.label}</span>
                  <Switch checked={t.enabled} onChange={() => toggle(t)} />
                </label>
              </>
            }
          />
        ))}
      </CellList>
      <p className="muted small" style={{ marginTop: 12 }}>
        Emails go only to patients who agree to emails. Recall, birthday, check-in and inquiry emails go out from 8 AM to 8 PM (Manila time).
      </p>
      {editing && <EditModal t={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

function EditModal({ t, onClose, onSaved }: { t: Template; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ subject: t.subject, body: t.body });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.put(`/emails/templates/${t.automation}`, v);
      toast("Saved");
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    if (!confirm("Use the original text? Your changes will be lost.")) return;
    const r = await api.post<{ subject: string; body: string }>(`/emails/templates/${t.automation}/reset`);
    setV({ subject: r.subject, body: r.body });
    toast("Original text is back");
  };
  return (
    <Modal
      wide title={t.label} onClose={onClose}
      footer={<>
        <Button variant="ghost" onClick={reset}>Use original text</Button>
        <div style={{ flex: 1 }} />
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={save}>Save</Button>
      </>}
    >
      <div className="stack">
        <div className="muted small">{t.when}</div>
        {err && <Alert tone="error">{err}</Alert>}
        <TemplateEditor automation={t.automation} subject={v.subject} body={v.body} onChange={setV} />
      </div>
    </Modal>
  );
}
