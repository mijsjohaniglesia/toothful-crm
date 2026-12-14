/**
 * Shared visual parts for the phone + desktop look. Re-exported from ui/index.
 * Switch (iOS style toggle), Segmented control, Avatar (initials), Cell list rows, Meter (level bar), Fab.
 */
import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./icons";

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  const sw = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={typeof label === "string" ? label : undefined}
      disabled={disabled}
      className={`switch${checked ? " on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-knob" />
    </button>
  );
  if (!label) return sw;
  return <label className="switch-row"><span>{label}</span>{sw}</label>;
}

export function Segmented<T extends string>({ options, value, onChange, full }: {
  options: { value: T; label: ReactNode; icon?: string }[]; value: T; onChange: (v: T) => void; full?: boolean;
}) {
  return (
    <div className={`segmented${full ? " full" : ""}`} role="tablist">
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={17} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

const AVATAR_TONES = ["#0f9488", "#2463c7", "#b26a00", "#7c4dcc", "#c2417a", "#1f8a4c"];
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const initials = ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const bg = AVATAR_TONES[h % AVATAR_TONES.length];
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, background: `color-mix(in srgb, ${bg} 16%, transparent)`, color: bg }} aria-hidden="true">
      {initials}
    </span>
  );
}

/** Grouped list (iOS style). Put <Cell> rows inside. */
export function CellList({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div className="cell-list" style={style}>{children}</div>;
}

/** One list row: leading (avatar/icon), title, sub, trailing (badge/number). Link or button. */
export function Cell({ to, onClick, leading, title, sub, trailing, chevron = true }: {
  to?: string; onClick?: () => void; leading?: ReactNode; title: ReactNode; sub?: ReactNode; trailing?: ReactNode; chevron?: boolean;
}) {
  const inner = (
    <>
      {leading && <span className="cell-lead">{leading}</span>}
      <span className="cell-main">
        <span className="cell-title">{title}</span>
        {sub && <span className="cell-sub">{sub}</span>}
      </span>
      {trailing && <span className="cell-trail">{trailing}</span>}
      {chevron && (to || onClick) && <Icon name="chevron" size={16} className="cell-chev" />}
    </>
  );
  if (to) return <Link to={to} className="cell">{inner}</Link>;
  if (onClick) return <button type="button" className="cell" onClick={onClick}>{inner}</button>;
  return <div className="cell">{inner}</div>;
}

/** Level bar: value against a limit (stock vs reorder level). Red when at or under the limit. */
export function Meter({ value, max, warnAt }: { value: number; max: number; warnAt?: number }) {
  const pct = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));
  const low = warnAt !== undefined && value <= warnAt;
  return (
    <span className="meter" aria-hidden="true">
      <span className="meter-fill" style={{ width: `${pct}%`, background: low ? "var(--red)" : "var(--teal)" }} />
      {warnAt !== undefined && max > 0 && <span className="meter-mark" style={{ left: `${Math.min(100, (warnAt / max) * 100)}%` }} />}
    </span>
  );
}

/** Round "+" button. Phone: floats above the tab bar. Desktop: hidden (use the page button). */
export function Fab({ onClick, to, label }: { onClick?: () => void; to?: string; label: string }) {
  if (to) return <Link to={to} className="fab" aria-label={label}><Icon name="plus" size={26} strokeWidth={2.4} /></Link>;
  return <button type="button" className="fab" aria-label={label} onClick={onClick}><Icon name="plus" size={26} strokeWidth={2.4} /></button>;
}

/** Phone-only back link at the top of a detail page. */
export function BackLink({ to, label = "Back" }: { to: string; label?: string }) {
  return <Link to={to} className="back-link"><Icon name="back" size={20} strokeWidth={2.2} />{label}</Link>;
}
