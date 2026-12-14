/** Display helpers. The clinic is in Manila (UTC+8, no DST). */
const TZ = "Asia/Manila";

export function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  const date = d.length === 10 ? new Date(`${d}T00:00:00+08:00`) : new Date(d);
  return date.toLocaleDateString("en-PH", { timeZone: TZ, year: "numeric", month: "short", day: "numeric" });
}

export function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-PH", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return `${fmtDate(iso)}, ${fmtTime(iso)}`;
}

export function fmtPeso(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

/** Today in Manila, YYYY-MM-DD. */
export function manilaToday(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** Manila date + HH:MM to ISO UTC. */
export function manilaToIso(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00+08:00`).toISOString();
}

export function fullName(p: { first_name: string; last_name: string }): string {
  return `${p.first_name} ${p.last_name}`.trim();
}
