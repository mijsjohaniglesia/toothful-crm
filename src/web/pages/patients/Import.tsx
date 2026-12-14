import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { Alert, BackLink, Badge, Button, Card, Checkbox, Field, Icon, PageHeader, Select, useIsPhone } from "../../ui";
import { fmtDate } from "../../format";
import { TARGETS, guessMapping, parseCsv, type TargetKey } from "./csv";

type Step = "upload" | "map" | "preview" | "done";

interface CheckRow {
  index: number;
  patient: { first_name: string; last_name: string; birthday: string | null; sex: string | null; mobile: string | null; email: string | null } | null;
  errors: string[];
  warnings: string[];
  duplicate: null | { kind: "existing"; patient_id: number; name: string } | { kind: "file"; row: number };
}
interface CheckResult { rows: CheckRow[]; summary: { total: number; ok: number; duplicates: number; errors: number } }

export default function ImportPatients() {
  const [step, setStep] = useState<Step>("upload");
  const [fileName, setFileName] = useState("");
  const [raw, setRaw] = useState("");
  const [table, setTable] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<TargetKey, number>>({} as Record<TargetKey, number>);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [include, setInclude] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<"all" | "issues">("all");
  const [result, setResult] = useState<{ imported: number; skipped_duplicates: number; skipped_errors: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const phone = useIsPhone();

  const headers = table[0] ?? [];
  const body = table.slice(1);

  const onFile = async (f: File | undefined) => {
    setErr(null);
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { setErr("File is too big. Keep it under 8 MB."); return; }
    if (/\.xlsx?$/i.test(f.name)) { setErr("This is an Excel file. Save it as CSV (File → Save As → CSV), then upload the CSV."); return; }
    const text = await f.text();
    const rows = parseCsv(text);
    if (rows.length < 2) { setErr("The file must have a header row and one or more patient rows."); return; }
    setFileName(f.name);
    setRaw(text);
    setTable(rows);
    setMapping(guessMapping(rows[0]));
    setStep("map");
  };

  const mapped = useMemo(() => body.map((r) => {
    const o: Record<string, string> = {};
    for (const t of TARGETS) {
      const i = mapping[t.key];
      if (i !== undefined && i >= 0) o[t.key] = r[i] ?? "";
    }
    return o;
  }), [body, mapping]);

  const hasName = mapping.full_name >= 0 || (mapping.first_name >= 0 && mapping.last_name >= 0);

  const runCheck = async () => {
    setBusy(true); setErr(null);
    try {
      const res = await api.post<CheckResult>("/patients/import/check", { rows: mapped });
      setCheck(res);
      setInclude(new Set());
      setStep("preview");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const runImport = async () => {
    setBusy(true); setErr(null);
    try {
      const res = await api.post<typeof result>("/patients/import", {
        rows: mapped, include_duplicates: [...include], raw, file_name: fileName,
      });
      setResult(res);
      setStep("done");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const steps: [Step, string][] = [["upload", "1 Upload"], ["map", "2 Match"], ["preview", "3 Check"], ["done", "4 Done"]];
  const order = steps.map((s) => s[0]);
  return (
    <>
      <BackLink to="/patients" label="Patients" />
      <div className="small hide-phone" style={{ marginBottom: 8 }}><Link to="/patients">← Patients</Link></div>
      <PageHeader title="Import patients" />
      <div className="steps">
        {steps.map(([s, label]) => (
          <span key={s} className={`step-pill${s === step ? " on" : order.indexOf(s) < order.indexOf(step) ? " done" : ""}`}>{label}</span>
        ))}
      </div>
      {err && <div style={{ marginBottom: 14 }}><Alert tone="error">{err}</Alert></div>}

      {step === "upload" && (
        <Card>
          <div className="stack">
            <p>Upload a CSV file. Row 1 must have the column names.</p>
            <Field label="CSV file">
              <input type="file" accept=".csv,text/csv,.txt" className="input" style={{ paddingTop: 9, maxWidth: 460 }}
                onChange={(e) => onFile(e.target.files?.[0])} />
            </Field>
          </div>
        </Card>
      )}

      {step === "map" && (
        <Card title={<div className="stack" style={{ gap: 2, minWidth: 0 }}><h2>Match columns</h2><span className="muted small imp-file">{fileName} · <span className="num">{body.length}</span> rows</span></div>}>
          <div className="stack">
            <p className="muted small">Check each match. Use "Skip" if the file does not have the field.</p>
            {phone ? (
              <div className="stack" style={{ gap: 14 }}>
                {TARGETS.map((t) => {
                  const i = mapping[t.key] ?? -1;
                  return (
                    <Field key={t.key} label={t.label} hint={i >= 0 && body[0]?.[i] ? <>e.g. {body[0][i]}</> : undefined}>
                      <Select
                        value={String(i)}
                        onChange={(e) => setMapping({ ...mapping, [t.key]: Number(e.target.value) })}
                        options={[{ value: "-1", label: "Skip" }, ...headers.map((h, j) => ({ value: String(j), label: h || `Column ${j + 1}` }))]}
                      />
                    </Field>
                  );
                })}
              </div>
            ) : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th style={{ width: 260 }}>Toothful field</th><th style={{ width: 300 }}>Column in file</th><th>Example</th></tr></thead>
              <tbody>
                {TARGETS.map((t) => {
                  const i = mapping[t.key] ?? -1;
                  return (
                    <tr key={t.key}>
                      <td>{t.label}</td>
                      <td>
                        <Select
                          value={String(i)}
                          onChange={(e) => setMapping({ ...mapping, [t.key]: Number(e.target.value) })}
                          options={[{ value: "-1", label: "Skip" }, ...headers.map((h, j) => ({ value: String(j), label: h || `Column ${j + 1}` }))]}
                        />
                      </td>
                      <td className="small muted">{i >= 0 ? body[0]?.[i] : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            )}
            {!hasName && <Alert tone="warn">Match "Full name", or "First name" and "Last name".</Alert>}
            <div className="row imp-btns">
              <Button onClick={() => setStep("upload")}>Back</Button>
              <Button variant="primary" busy={busy} disabled={!hasName} onClick={runCheck}>Check rows</Button>
            </div>
          </div>
        </Card>
      )}

      {step === "preview" && check && (
        <div className="stack" style={{ gap: 16 }}>
          <div className="facts">
            <div className="fact"><span className="v">{check.summary.total}</span><span className="k">Rows</span></div>
            <div className="fact"><span className="v" style={{ color: "var(--green)" }}>{check.summary.ok}</span><span className="k"><span className="dot green" />Ready</span></div>
            <div className="fact"><span className="v" style={{ color: "var(--amber)" }}>{check.summary.duplicates}</span><span className="k"><span className="dot amber" />Duplicates</span></div>
            <div className="fact"><span className="v" style={{ color: "var(--red)" }}>{check.summary.errors}</span><span className="k"><span className="dot red" />Errors (skip)</span></div>
          </div>
          <Card
            flush
            title="Preview"
            actions={
              <Select value={filter} onChange={(e) => setFilter(e.target.value as "all" | "issues")} style={{ width: 180 }}
                options={[{ value: "all", label: "All rows" }, { value: "issues", label: "Problems" }]} />
            }
          >
            {check.summary.duplicates > 0 && <p className="muted small imp-note">Duplicates are skipped. Tick "Import anyway" to add one.</p>}
            <div className="table-wrap imp-preview">
              <table className="table">
                <thead><tr><th>Row</th><th>Name</th><th>Mobile</th><th>Email</th><th>Birthday</th><th>Sex</th><th>Check</th></tr></thead>
                <tbody>
                  {check.rows
                    .filter((r) => filter === "all" || r.errors.length || r.warnings.length || r.duplicate)
                    .map((r) => (
                      <tr key={r.index} className={r.errors.length ? "row-err" : r.duplicate ? "row-dup" : ""}>
                        <td className="muted">{r.index + 2}</td>
                        <td>{r.patient ? `${r.patient.last_name}, ${r.patient.first_name}` : <span className="muted">—</span>}</td>
                        <td>{r.patient?.mobile ?? ""}</td>
                        <td className="small">{r.patient?.email ?? ""}</td>
                        <td>{r.patient?.birthday ? fmtDate(r.patient.birthday) : ""}</td>
                        <td>{r.patient?.sex ?? ""}</td>
                        <td>
                          <div className="stack" style={{ gap: 4 }}>
                            {r.errors.length > 0 && <span className="red small">{r.errors.join(". ")}</span>}
                            {r.duplicate && (
                              <div className="row wrap" style={{ gap: 8 }}>
                                <Badge tone="amber">Duplicate</Badge>
                                <span className="small">
                                  {r.duplicate.kind === "existing"
                                    ? <>Same name + mobile as <Link to={`/patients/${r.duplicate.patient_id}`} target="_blank">{r.duplicate.name}</Link></>
                                    : <>Same as row {r.duplicate.row + 1} in this file</>}
                                </span>
                                <Checkbox
                                  label={<span className="small">Import anyway</span>}
                                  checked={include.has(r.index)}
                                  onChange={(v) => { const n = new Set(include); if (v) n.add(r.index); else n.delete(r.index); setInclude(n); }}
                                />
                              </div>
                            )}
                            {r.warnings.map((w) => <span key={w} className="small" style={{ color: "var(--amber)" }}>{w}</span>)}
                            {!r.errors.length && !r.duplicate && !r.warnings.length && <Badge tone="green">OK</Badge>}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Card>
          <div className="row imp-btns">
            <Button onClick={() => setStep("map")}>Back</Button>
            <Button variant="primary" busy={busy} disabled={check.summary.ok + include.size === 0} onClick={runImport}>
              Import {check.summary.ok + include.size} patients
            </Button>
          </div>
        </div>
      )}

      {step === "done" && result && (
        <Card>
          <div className="stack">
            <Alert tone="ok"><Icon name="check" size={18} style={{ verticalAlign: -3 }} /> Imported {result.imported} {result.imported === 1 ? "patient" : "patients"}.</Alert>
            {(result.skipped_duplicates > 0 || result.skipped_errors > 0) && (
              <p className="muted">Skipped {result.skipped_duplicates} duplicates and {result.skipped_errors} rows with errors.</p>
            )}
            <p className="muted small">New patients get status Active. If the file has no consent data, set the privacy consent on each profile.</p>
            <div className="row wrap">
              <Link className="btn primary" to="/patients">See patients</Link>
              <Button onClick={() => { setStep("upload"); setTable([]); setCheck(null); setResult(null); }}>Import more</Button>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
