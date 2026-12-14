import { useState } from "react";
import { ROLE_LABEL, ROLE_SUMMARY, STAFF_ROLES, type StaffRole } from "../../shared/roles";
import { api } from "../api";
import { Alert, Avatar, Badge, Button, Cell, CellList, Empty, Field, Icon, Input, Modal, Select, useApi, useToast } from "../ui";

interface Member { id: number; name: string; email: string; role: StaffRole; status: "active" | "invited" | "off" }
interface Link { link: string; email: "sent" | "mocked" | "failed" }

const STATUS = { active: ["green", "Active"], invited: ["amber", "Invited"], off: [undefined, "Off"] } as const;
const ROLE_OPTIONS = STAFF_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }));

/** Settings → Staff (owner only). */
export default function Staff() {
  const { data, error, reload } = useApi<{ staff: Member[] }>("/staff");
  const [open, setOpen] = useState<Member | "new" | null>(null);
  if (error) return <Alert tone="error">{error}</Alert>;
  if (!data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  return (
    <div className="stack">
      <div><Button variant="primary" onClick={() => setOpen("new")}><Icon name="plus" size={18} />Add staff</Button></div>
      {data.staff.length === 0 ? <Empty title="No staff" icon="patients" /> : (
        <CellList>
          {data.staff.map((m) => (
            <Cell key={m.id} onClick={() => setOpen(m)} leading={<Avatar name={m.name} size={42} />} title={m.name}
              sub={`${ROLE_LABEL[m.role]} · ${m.email}`} trailing={<Badge tone={STATUS[m.status][0]}>{STATUS[m.status][1]}</Badge>} />
          ))}
        </CellList>
      )}
      {open && <StaffModal member={open === "new" ? null : open} onChanged={reload} onClose={() => setOpen(null)} />}
    </div>
  );
}

function StaffModal({ member, onChanged, onClose }: { member: Member | null; onChanged: () => void; onClose: () => void }) {
  const [f, setF] = useState({ name: member?.name ?? "", email: member?.email ?? "", role: member?.role ?? ("secretary" as StaffRole) });
  const [link, setLink] = useState<Link | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await work(); onChanged(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    if (!member) { setLink(await api.post<Link>("/staff", f)); return; }
    await api.patch(`/staff/${member.id}`, { name: f.name, role: f.role });
    toast("Saved");
    onClose();
  });
  const newLink = () => run(async () => { setLink(await api.post<Link>(`/staff/${member!.id}/invite`)); });
  const setActive = (active: boolean) => run(async () => {
    await api.patch(`/staff/${member!.id}`, { active });
    toast(active ? "Login on" : "Login off");
    onClose();
  });
  const remove = () => {
    if (!window.confirm(`Delete the login of ${member!.name}? Patient records stay.`)) return;
    run(async () => { await api.del(`/staff/${member!.id}`); toast("Login deleted"); onClose(); });
  };

  if (link) {
    return (
      <Modal title="Password link" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <div className="stack">
          {link.email === "sent" && <Alert tone="ok">Email sent to {f.email}.</Alert>}
          {link.email === "failed" && <Alert tone="warn">The email did not send. Copy the link and send it yourself.</Alert>}
          <p>Send this link only to {f.name}. It works one time and ends after 7 days.</p>
          <div className="code" style={{ overflowWrap: "anywhere" }}>{link.link}</div>
          <div><Button onClick={async () => {
            try { await navigator.clipboard.writeText(link.link); toast("Copied"); } catch { setError("Select the link and copy it."); }
          }}>Copy link</Button></div>
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={member ? member.name : "Add staff"} onClose={onClose} footer={
      <>
        {member && <Button variant="danger" onClick={remove} disabled={busy} style={{ marginRight: "auto" }}>Delete</Button>}
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button variant="primary" busy={busy} onClick={save}>{member ? "Save" : "Create link"}</Button>
      </>
    }>
      <div className="stack">
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email"><Input type="email" value={f.email} readOnly={!!member} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Role" hint={ROLE_SUMMARY[f.role]}>
          <Select value={f.role} options={ROLE_OPTIONS} onChange={(e) => setF({ ...f, role: e.target.value as StaffRole })} />
        </Field>
        {member && (
          <div className="row wrap">
            {member.status !== "off" && <Button size="sm" disabled={busy} onClick={newLink}>New password link</Button>}
            <Button size="sm" disabled={busy} onClick={() => setActive(member.status === "off")}>{member.status === "off" ? "Turn on login" : "Turn off login"}</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
