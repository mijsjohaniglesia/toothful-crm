import { Link } from "react-router-dom";
import { fmtDate, fmtTime, fullName } from "../format";
import { Card, Cell, CellList, Empty, Icon, PageHeader, useApi } from "../ui";
import { InstallCard } from "../ui/pwa";

interface Dash {
  today: string;
  appointments: { id: number; starts_at: string; duration_min: number; procedure: string | null; status: string; patient_id: number; first_name: string; last_name: string }[];
  counts: { recallDue: number; newLeads: number; needsReply: number; lowStock: number; expiringSoon: number; patients: number };
}

/** Status color = left bar + dot. Words only where the color is not enough. */
const STATUS: Record<string, { color: string; label: string }> = {
  booked: { color: "var(--blue)", label: "Booked" },
  confirmed: { color: "var(--teal)", label: "Confirmed" },
  done: { color: "var(--green)", label: "Done" },
  no_show: { color: "var(--red)", label: "No-show" },
  cancelled: { color: "var(--muted)", label: "Cancelled" },
};

export default function Dashboard() {
  const { data } = useApi<Dash>("/dashboard");
  if (!data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  const c = data.counts;
  const stock = c.lowStock + c.expiringSoon;
  // Only what needs action. No count = no row.
  const todo = [
    { n: c.needsReply, label: "Reply to chats", to: "/inbox", icon: "inbox", tone: "red" },
    { n: c.newLeads, label: "New leads", to: "/leads", icon: "leads", tone: "blue" },
    { n: c.recallDue, label: "Recall due", to: "/patients?status=recall_due", icon: "recall", tone: "teal" },
    { n: stock, label: "Low or expiring stock", to: "/inventory", icon: "inventory", tone: "amber" },
  ].filter((t) => t.n > 0);
  const active = data.appointments.filter((a) => a.status !== "cancelled");
  const done = data.appointments.filter((a) => a.status === "done").length;
  return (
    <>
      <PageHeader title="Today" sub={fmtDate(data.today)} />
      <InstallCard />
      <div className="today-grid">
      <div className="today-todo">
      {todo.length > 0 ? (
        <CellList>
          {todo.map((t) => (
            <Cell
              key={t.to}
              to={t.to}
              leading={<span className={`todo-ico ${t.tone}`}><Icon name={t.icon} size={20} /></span>}
              title={t.label}
              trailing={<span className={`todo-n ${t.tone}`}>{t.n}</span>}
            />
          ))}
        </CellList>
      ) : (
        <div className="all-clear"><Icon name="check" size={18} strokeWidth={2.4} /> All done</div>
      )}
      </div>
      <div className="today-agenda">
      <Card
        title={
          <div className="row" style={{ gap: 10 }}>
            <h2>Appointments</h2>
            {active.length > 0 && <span className="badge teal num">{done}/{active.length}</span>}
          </div>
        }
        actions={<Link to="/calendar" className="btn ghost sm" aria-label="Calendar"><Icon name="calendar" size={18} /> <Icon name="chevron" size={14} /></Link>}
      >
        {data.appointments.length === 0 ? (
          <Empty title="No appointments" icon="calendar" />
        ) : (
          <div className="agenda">
            {data.appointments.map((a) => {
              const st = STATUS[a.status] ?? { color: "var(--muted)", label: a.status };
              return (
                <Link key={a.id} to={`/calendar?date=${data.today}&open=${a.id}`} className="agenda-row" style={a.status === "cancelled" ? { opacity: 0.55 } : undefined}>
                  <span className="agenda-time">{fmtTime(a.starts_at)}</span>
                  <span className="agenda-bar" style={{ background: st.color }} />
                  <span style={{ minWidth: 0 }}>
                    <div className="agenda-who">{fullName(a)}</div>
                    <div className="agenda-what">{[a.procedure, `${a.duration_min} min`].filter(Boolean).join(" · ")}</div>
                  </span>
                  <span className="badge" style={{ color: st.color }}><span className="dot" style={{ background: st.color }} />{st.label}</span>
                </Link>
              );
            })}
          </div>
        )}
      </Card>
      </div>
      </div>
    </>
  );
}
