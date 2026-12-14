import { useEffect, useState } from "react";
import { api } from "../../api";
import { fmtDateTime } from "../../format";
import { Alert, Badge, Button, Card, Field, Icon, Modal, Select, useApi, useToast } from "../../ui";
import { TemplateEditor } from "./shared";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

interface Campaign {
  id: number; segment_label: string; subject: string; total: number; created_at: string;
  queued: number; done: number; failed: number; skipped: number;
}

export default function Promo() {
  const toast = useToast();
  const tpl = useApi<{ templates: { automation: string; subject: string; body: string }[] }>("/emails/templates");
  const camps = useApi<{ campaigns: Campaign[] }>("/emails/campaigns");
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("active");
  const [month, setMonth] = useState(String(new Date().getMonth() + 1));
  const [v, setV] = useState<{ subject: string; body: string } | null>(null);
  const [count, setCount] = useState<{ count: number; emailable: number; label: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const segment = kind === "status" ? `status:${status}` : kind === "birthday_month" ? `birthday_month:${month}` : kind;

  useEffect(() => {
    if (v || !tpl.data) return;
    const p = tpl.data.templates.find((t) => t.automation === "promo");
    if (p) setV({ subject: p.subject, body: p.body });
  }, [tpl.data, v]);

  useEffect(() => {
    setCount(null);
    api.get<{ count: number; emailable: number; label: string }>(`/emails/segments/count?segment=${encodeURIComponent(segment)}`)
      .then(setCount).catch(() => setCount(null));
  }, [segment]);

  // While a promo is still going out, refresh its progress.
  const sending = camps.data?.campaigns.some((c) => c.queued > 0);
  useEffect(() => {
    if (!sending) return;
    const t = setInterval(camps.reload, 15_000);
    return () => clearInterval(t);
  }, [sending]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    if (!v) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ queued: number }>("/emails/promo", { segment, ...v });
      toast(`Sending to ${r.queued} patients`);
      setConfirming(false);
      camps.reload();
    } catch (e) {
      setErr((e as Error).message);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    if (!v) return;
    try {
      await api.put("/emails/templates/promo", v);
      toast("Draft saved");
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const cancel = async (id: number) => {
    if (!confirm("Stop this promo? Emails not sent yet will not go out.")) return;
    const r = await api.post<{ cancelled: number }>(`/emails/campaigns/${id}/cancel`);
    toast(`${r.cancelled} emails stopped`);
    camps.reload();
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <Card title="1. Who">
        <div className="row wrap" style={{ alignItems: "end" }}>
          <div style={{ flex: "1 1 260px", minWidth: 0, maxWidth: 360 }}>
            <Field label="Group">
              <Select value={kind} onChange={(e) => setKind(e.target.value)} options={[
                { value: "all", label: "All patients (email OK)" },
                { value: "recall_due", label: "Recall due" },
                { value: "status", label: "By status" },
                { value: "birthday_month", label: "Birthday month" },
              ]} />
            </Field>
          </div>
          {kind === "status" && (
            <div style={{ flex: "1 1 160px", minWidth: 0, maxWidth: 220 }}>
              <Field label="Status">
                <Select value={status} onChange={(e) => setStatus(e.target.value)} options={[
                  { value: "active", label: "Active" }, { value: "recall_due", label: "Recall due" },
                  { value: "inactive", label: "Inactive" }, { value: "lead", label: "Lead" },
                ]} />
              </Field>
            </div>
          )}
          {kind === "birthday_month" && (
            <div style={{ flex: "1 1 160px", minWidth: 0, maxWidth: 220 }}>
              <Field label="Month">
                <Select value={month} onChange={(e) => setMonth(e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
              </Field>
            </div>
          )}
          <div style={{ paddingBottom: 10, flex: "1 1 160px" }}>
            {count ? (
              <span><b className="num" style={{ fontSize: 24 }}>{count.count}</b> {count.count === 1 ? "patient" : "patients"}</span>
            ) : <span className="spinner" style={{ color: "var(--teal)" }} aria-label="Counting" />}
          </div>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>Count includes only patients who agree to emails.</p>
      </Card>

      <Card title="2. Email" actions={<Button size="sm" onClick={saveDraft} disabled={!v}>Save draft</Button>}>
        {v ? <TemplateEditor automation="promo" subject={v.subject} body={v.body} onChange={setV} /> : <span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" />}
      </Card>

      {err && <Alert tone="error">{err}</Alert>}
      <div className="row wrap">
        <Button variant="primary" style={{ flex: "0 1 auto" }} disabled={!v || !count?.count} onClick={() => setConfirming(true)}>
          <Icon name="send" size={18} /> Send to {count?.count ?? 0} {count?.count === 1 ? "patient" : "patients"}
        </Button>
        <span className="muted small">Sends in small groups every 5 min, 8 AM to 8 PM.</span>
      </div>

      <Card title="Sent promos" flush>
        {!camps.data?.campaigns.length ? (
          <div className="empty"><h3>No promos yet</h3></div>
        ) : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Date</th><th>Subject</th><th>Group</th><th>Progress</th><th /></tr></thead>
            <tbody>
              {camps.data.campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(c.created_at)}</td>
                  <td>{c.subject}</td>
                  <td className="small">{c.segment_label}</td>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>
                    {c.done}/{c.total} sent
                    {c.queued > 0 && <> · <Badge tone="amber">{c.queued} waiting</Badge></>}
                    {c.failed > 0 && <> · <Badge tone="red">{c.failed} failed</Badge></>}
                    {c.skipped > 0 && <> · {c.skipped} skipped</>}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {c.queued > 0 && <Button size="sm" variant="ghost" onClick={() => cancel(c.id)}>Stop</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>

      {confirming && v && count && (
        <Modal title="Send this email?" onClose={() => setConfirming(false)} footer={<>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="primary" busy={busy} onClick={send}>Yes, send it</Button>
        </>}>
          <div className="stack">
            <p><b>{count.count}</b> {count.count === 1 ? "patient" : "patients"} ({count.label.toLowerCase()}) will get:</p>
            <p style={{ fontWeight: 600 }}>{v.subject}</p>
            <p className="muted small">To stop it while it sends, use Stop in Sent promos.</p>
          </div>
        </Modal>
      )}
    </div>
  );
}
