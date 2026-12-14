import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Alert, Avatar, Badge, Button, Card, Cell, CellList, Empty, Fab, Icon, Input, PageHeader, Segmented, useApi, useIsPhone } from "../../ui";
import { useCan } from "../../access";
import { fmtDate, fullName } from "../../format";
import { STATUS_LABEL, STATUS_TONE, type Patient, type PatientStatus } from "./types";

const PAGE = 50;
type Filter = "" | PatientStatus;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "recall_due", label: "Recall" },
  { value: "lead", label: "Lead" },
  { value: "inactive", label: "Inactive" },
];

function StatusBadge({ s }: { s: PatientStatus }) {
  const tone = STATUS_TONE[s];
  return <Badge tone={tone}><span className={`dot ${tone ?? ""}`} />{STATUS_LABEL[s] ?? s}</Badge>;
}

export default function PatientList() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const phone = useIsPhone();
  const owner = useCan()("owner");
  const status = (params.get("status") ?? "") as Filter;
  const page = Math.max(Number(params.get("page")) || 0, 0);
  const [q, setQ] = useState(params.get("q") ?? "");
  const [debounced, setDebounced] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== "page") next.delete("page");
    setParams(next, { replace: true });
  };
  useEffect(() => {
    if ((params.get("q") ?? "") !== debounced) setParam("q", debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const qs = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (debounced) qs.set("q", debounced);
  if (status) qs.set("status", status);
  const { data, error, loading } = useApi<{ patients: Patient[]; total: number }>(`/patients?${qs}`);
  const total = data?.total ?? 0;
  const list = data?.patients ?? [];

  return (
    <>
      <PageHeader
        title="Patients"
        sub={data ? <span className="num">{total}</span> : " "}
        actions={
          <>
            {owner && <Link to="/patients/import" className="btn ghost"><Icon name="download" size={18} />Import</Link>}
            <Link to="/patients/new" className="btn primary hide-phone"><Icon name="plus" size={18} />Add patient</Link>
          </>
        }
      />
      <div className="pl-tools">
        <label className="pl-search">
          <Icon name="search" size={18} />
          <Input
            autoFocus={!phone}
            type="search"
            placeholder="Name or mobile"
            aria-label="Search patients"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <Segmented<Filter> options={FILTERS} value={status} onChange={(v) => setParam("status", v)} />
      </div>
      {error && <Alert tone="error">{error}</Alert>}

      {data && list.length === 0 ? (
        <Card>
          <Empty icon="patients" title={debounced || status ? "No match" : "No patients"}>
            {!debounced && !status && (
              <div className="row wrap" style={{ justifyContent: "center", marginTop: 12 }}>
                <Link to="/patients/new" className="btn primary">Add patient</Link>
                {owner && <Link to="/patients/import" className="btn">Import CSV</Link>}
              </div>
            )}
          </Empty>
        </Card>
      ) : phone ? (
        loading && !data ? (
          <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>
        ) : (
          <CellList>
            {list.map((p) => {
              const due = p.status === "recall_due" && p.recall_date;
              return (
                <Cell
                  key={p.id}
                  to={`/patients/${p.id}`}
                  leading={<Avatar name={fullName(p)} size={42} />}
                  title={fullName(p)}
                  sub={
                    <>
                      {p.mobile ?? p.email ?? "—"}
                      {due && <span className="red"> · <Icon name="recall" size={13} style={{ verticalAlign: -2 }} /> {fmtDate(p.recall_date)}</span>}
                    </>
                  }
                  trailing={<span className={`dot ${STATUS_TONE[p.status] ?? ""}`} title={STATUS_LABEL[p.status]} aria-label={STATUS_LABEL[p.status]} />}
                />
              );
            })}
          </CellList>
        )
      ) : (
        <Card flush>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Mobile</th>
                  <th>Email</th>
                  <th>Birthday</th>
                  <th>Status</th>
                  <th>Recall</th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className="click" onClick={() => nav(`/patients/${p.id}`)}>
                    <td>
                      <Link to={`/patients/${p.id}`} onClick={(e) => e.stopPropagation()} className="pl-name">
                        <Avatar name={fullName(p)} size={32} />
                        <span><strong>{p.last_name}</strong>, {p.first_name}</span>
                      </Link>
                      {!p.privacy_consent && <span className="small muted" title="No data privacy consent"> · no consent</span>}
                    </td>
                    <td>{p.mobile ?? <span className="muted">—</span>}</td>
                    <td className="small">{p.email ?? <span className="muted">—</span>}</td>
                    <td>{fmtDate(p.birthday)}</td>
                    <td><StatusBadge s={p.status} /></td>
                    <td className={p.recall_date && p.status === "recall_due" ? "red" : ""}>{fmtDate(p.recall_date)}</td>
                  </tr>
                ))}
                {loading && !data && (
                  <tr><td colSpan={6} className="muted">Loading…</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {total > PAGE && (
        <div className="row between" style={{ marginTop: 14 }}>
          <span className="muted small num">
            {page * PAGE + 1}–{Math.min((page + 1) * PAGE, total)} / {total}
          </span>
          <div className="row" style={{ gap: 8 }}>
            <Button size="sm" aria-label="Previous page" disabled={page === 0} onClick={() => setParam("page", String(page - 1))}>
              <Icon name="back" size={16} />{!phone && "Previous"}
            </Button>
            <Button size="sm" aria-label="Next page" disabled={(page + 1) * PAGE >= total} onClick={() => setParam("page", String(page + 1))}>
              {!phone && "Next"}<Icon name="chevron" size={16} />
            </Button>
          </div>
        </div>
      )}
      <Fab to="/patients/new" label="Add patient" />
    </>
  );
}
