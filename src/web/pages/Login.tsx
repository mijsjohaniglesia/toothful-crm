import { useState } from "react";
import { api } from "../api";
import { Alert, Button, Field, Input } from "../ui";

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/login", { email, password });
      onLogin();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <div className="brand" style={{ padding: 0, fontSize: 21 }}>
          <img src="/icons/icon.svg" alt="" style={{ width: 44, height: 44, borderRadius: 12 }} /> Toothful
        </div>
        <h1>Log in</h1>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Email"><Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <Button variant="primary" busy={busy} type="submit">Log in</Button>
      </form>
    </div>
  );
}
