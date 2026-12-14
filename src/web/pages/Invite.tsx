import { useEffect, useState } from "react";
import { api } from "../api";
import { Alert, Button, Field, Input } from "../ui";
import { forgetDeviceData } from "../ui/pwa";

interface Info { name: string; email: string; role: string; clinicName: string }

/** Staff member opens the link from the owner and sets a password. */
export default function Invite({ onDone }: { onDone: () => void }) {
  const [token] = useState(() => window.location.hash.slice(1));
  const [info, setInfo] = useState<Info | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.post<Info>("/auth/invite", { token }).then(setInfo).catch((e: Error) => setError(e.message));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api.post("/auth/invite/accept", { token, password });
      await forgetDeviceData();
      onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <div className="brand" style={{ padding: 0, fontSize: 21 }}>
          <img src="/icons/icon.svg" alt="" style={{ width: 44, height: 44, borderRadius: 12 }} /> {info?.clinicName || "Toothful"}
        </div>
        <h1>Set your password</h1>
        {error && <Alert tone="error">{error}</Alert>}
        {info ? (
          <>
            <p className="muted">{info.name} · {info.role}</p>
            <Field label="Email"><Input type="email" autoComplete="username" value={info.email} readOnly /></Field>
            <Field label="Password" hint="At least 8 characters.">
              <Input type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
            </Field>
            <Button variant="primary" busy={busy} type="submit">Save and log in</Button>
          </>
        ) : error ? <a className="btn" href="/">Go to login</a> : <span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" />}
      </form>
    </div>
  );
}
