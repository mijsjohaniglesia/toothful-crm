/**
 * Shared UI kit. Feature sessions may USE these but should not change their props.
 * Add new shared pieces in a new file under ui/ instead of editing this one.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { fullName } from "../format";
import { Sheet } from "./Sheet";
import { useIsPhone } from "./motion";
import { Icon } from "./icons";
export { Icon } from "./icons";
export { Sheet } from "./Sheet";
export { Switch, Segmented, Avatar, CellList, Cell, Meter, Fab, BackLink } from "./kit";
export { useIsPhone, haptic, spring } from "./motion";

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <div className={`card${flush ? " flush" : ""}`}>
      {(title || actions) && (
        <div className="card-title" style={flush ? { padding: "16px 20px 0" } : undefined}>
          {typeof title === "string" ? <h2>{title}</h2> : title}
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "danger" | "ghost"; size?: "sm"; busy?: boolean };
export function Button({ variant, size, busy, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button className={["btn", variant, size, className].filter(Boolean).join(" ")} disabled={disabled || busy} {...rest}>
      {busy ? <span className="spinner" aria-label="Wait" /> : children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </label>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`input ${props.className ?? ""}`} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`textarea ${props.className ?? ""}`} />;
}

export function Select({ options, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  return (
    <select {...props} className={`select ${props.className ?? ""}`}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Checkbox({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Badge({ tone, children }: { tone?: "teal" | "red" | "amber" | "green" | "blue"; children: ReactNode }) {
  return <span className={`badge ${tone ?? ""}`}>{children}</span>;
}

export function Alert({ tone = "info", children }: { tone?: "error" | "ok" | "info" | "warn"; children: ReactNode }) {
  return <div className={`alert ${tone}`}>{children}</div>;
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: string }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon"><Icon name={icon} size={30} /></div>}
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const phone = useIsPhone();
  useEffect(() => {
    if (phone) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose, phone]);
  if (phone) return <Sheet title={title} onClose={onClose} footer={footer}>{children}</Sheet>;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? " wide" : ""}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={16} strokeWidth={2.6} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist" data-scroll-x>
      {tabs.map((t) => (
        <button key={t.value} role="tab" className={`tab${t.value === value ? " active" : ""}`} onClick={() => onChange(t.value)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ---------- toast ----------
const ToastCtx = createContext<(msg: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<number>(undefined);
  const show = useCallback((m: string) => {
    setMsg(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), 3000);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast" role="status">{msg}</div>}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------- data hook ----------
/** const { data, error, loading, reload } = useApi<T>("/patients"). Pass null to skip. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setLoading(true);
    api.get<T>(path)
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e: Error) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [path, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1), setData };
}

// ---------- patient picker (uses GET /api/patients?q=) ----------
export interface PatientLite { id: number; first_name: string; last_name: string; mobile: string | null; email: string | null }

export function PatientPicker({ value, onChange, placeholder = "Name or mobile" }: {
  value: PatientLite | null; onChange: (p: PatientLite | null) => void; placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PatientLite[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(() => {
      api.get<{ patients: PatientLite[] }>(`/patients?q=${encodeURIComponent(q)}&limit=8`)
        .then((d) => setResults(d.patients ?? [])).catch(() => setResults([]));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);
  if (value) {
    return (
      <div className="row between input" style={{ height: 40 }}>
        <span>{fullName(value)} {value.mobile && <span className="muted small">· {value.mobile}</span>}</span>
        <Button variant="ghost" size="sm" onClick={() => onChange(null)}>Change</Button>
      </div>
    );
  }
  return (
    <div style={{ position: "relative" }}>
      <Input value={q} placeholder={placeholder} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
      {open && results.length > 0 && (
        <div className="card" style={{ position: "absolute", top: 44, left: 0, right: 0, padding: 6, zIndex: 20 }}>
          {results.map((p) => (
            <div key={p.id} className="nav-link" style={{ cursor: "pointer" }} onMouseDown={() => { onChange(p); setOpen(false); setQ(""); }}>
              <span>{fullName(p)}</span>
              <span className="muted small">{p.mobile ?? ""}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
