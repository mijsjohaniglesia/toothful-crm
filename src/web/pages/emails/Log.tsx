import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { fmtDateTime } from "../../format";
import { Alert, Badge, Button, Card, Cell, CellList, Field, Icon, Input, Select, useApi, useIsPhone, useToast } from "../../ui";
import { AUTOMATION_ICONS, LABELS, labelOf } from "./shared";

interface Row {
  id: number; automation: string; to_email: string; subject: string; status: string; error: string | null; sent_at: string;
  patient_id: number | null; lead_id: number | null; first_name: string | null; last_name: string | null; lead_name: string | null;
}

const PAGE = 50;
const STATUS_TONE: Record<string, "green" | "blue" | "red" | "amber" | undefined> = {
  sent: "green", mocked: "blue", failed: "red", queued: "amber", sending: "amber", skipped: undefined,
};
const STATUS_LABEL: Record<string, string> = {
  sent: "Sent", mocked: "Test mode", failed: "Failed", queued: "Waiting", sending: "Sending", skipped: "Skipped",
};

export default function Log() {
  const toast = useToast();
  const phone = useIsPhone();
  const [f, setF] = useState({ automation: "", status: "", q: "", from: "", to: "" });
  const [offset, setOffset] = useState(0);
  const [running, setRunning] = useState(false);
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), limit: String(PAGE), offset: String(offset) });
  const { data, error, reload } = useApi<{ rows: Row[]; total: number }>(`/emails/log?${qs}`);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setOffset(0); setF({ ...f, [k]: e.target.value }); };

  const runNow = async () => {
    setRunning(true);
    try {
      const r = await api.post<{ sent: number; failed: number; note?: string }>("/emails/run");
      toast(r.note ?? (r.sent + r.failed === 0 ? "Nothing is due right now" : `${r.sent} done, ${r.failed} failed`));
      reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card>
        <div style={{ display: "grid", gap: phone ? 10 : 16, gridTemplateColumns: phone ? "1fr 1fr" : "1.3fr 1fr 1fr 0.8fr 0.8fr", alignItems: "end" }}>
          <div style={phone ? { gridColumn: "1 / -1" } : undefined}>
            <Field label="Search">
              <Input type="search" placeholder="Name, email, subject" value={f.q} onChange={set("q")} />
            </Field>
          </div>
          <Field label="Type">
            <Select value={f.automation} onChange={set("automation")} options={[
              { value: "", label: "All types" },
              ...Object.entries(LABELS).map(([value, label]) => ({ value, label })),
              { value: "test", label: "Tests" },
            ]} />
          </Field>
          <Field label="Status">
            <Select value={f.status} onChange={set("status")} options={[
              { value: "", label: "All" }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
            ]} />
          </Field>
          <Field label="From"><Input type="date" value={f.from} onChange={set("from")} /></Field>
          <Field label="To"><Input type="date" value={f.to} onChange={set("to")} /></Field>
        </div>
      </Card>

      <div className="row between">
        <span className="muted small num">{data ? `${data.total} ${data.total === 1 ? "email" : "emails"}` : ""}</span>
        <Button size="sm" busy={running} onClick={runNow} title="The app checks every 5 minutes. This checks now.">
          <Icon name="send" size={16} /> Send due now
        </Button>
      </div>

      {error && <Alert tone="error">{error}</Alert>}
      {!data ? (
        <div className="empty"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>
      ) : data.rows.length === 0 ? (
        <Card><div className="empty" style={{ padding: 24 }}><h3>No emails</h3></div></Card>
      ) : phone ? (
        <CellList>
          {data.rows.map((r) => {
            const who = r.patient_id && r.first_name ? `${r.first_name} ${r.last_name ?? ""}`.trim() : r.lead_name ?? r.to_email;
            return (
              <Cell
                key={r.id}
                to={r.patient_id ? `/patients/${r.patient_id}` : undefined}
                chevron={false}
                leading={
                  <span style={{ width: 36, height: 36, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--surface-2)", color: "var(--muted)" }}>
                    <Icon name={AUTOMATION_ICONS[r.automation.replace(/^test:/, "")] ?? "emails"} size={18} />
                  </span>
                }
                title={who}
                sub={
                  <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{r.subject}</span>
                    <span style={{ fontSize: 13 }}>{labelOf(r.automation)} · {fmtDateTime(r.sent_at)}</span>
                    {r.error && <span style={{ color: "var(--red)", whiteSpace: "normal" }}>{r.error}</span>}
                  </span>
                }
                trailing={<Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status] ?? r.status}</Badge>}
              />
            );
          })}
        </CellList>
      ) : (
        <Card flush>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Time</th><th>Type</th><th>To</th><th>Subject</th><th>Status</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(r.sent_at)}</td>
                  <td className="small">{labelOf(r.automation)}</td>
                  <td className="small">
                    {r.patient_id && r.first_name ? <Link to={`/patients/${r.patient_id}`}>{r.first_name} {r.last_name}</Link>
                      : r.lead_name ? <span>{r.lead_name}</span> : null}
                    <div className="muted">{r.to_email}</div>
                  </td>
                  <td className="small">{r.subject}</td>
                  <td className="small">
                    <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
                    {r.error && <div style={{ color: "var(--red)", marginTop: 4, maxWidth: 260 }}>{r.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </Card>
      )}
      {data && data.total > PAGE && (
        <div className="row" style={{ justifyContent: "center" }}>
          <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Newer</Button>
          <span className="muted small">{offset + 1}–{Math.min(offset + PAGE, data.total)} of {data.total}</span>
          <Button size="sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>Older</Button>
        </div>
      )}
    </div>
  );
}
