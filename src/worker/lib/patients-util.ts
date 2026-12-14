/** Helpers shared by the patients and odontogram modules (session A). */
import { badRequest } from "./http";

export const PATIENT_STATUSES = ["lead", "active", "recall_due", "inactive"] as const;
export const SEXES = ["M", "F", "Other"] as const;

export const CONDITIONS = [
  "caries", "filled", "crown", "root_canal", "missing", "for_extraction",
  "extracted", "implant", "bridge", "sealant", "healthy",
] as const;
export type Condition = (typeof CONDITIONS)[number];
export const SURFACES = ["M", "O", "D", "B", "L"] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDate(v: unknown): boolean {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Valid YYYY-MM-DD or null. Throws with the field label when the value is present but wrong. */
export function dateField(v: unknown, label: string): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (!isDate(v)) badRequest(`${label} must be a date (YYYY-MM-DD).`);
  return v as string;
}

/** Valid FDI tooth number: adult 11-48, child 51-85. */
export function isTooth(n: number): boolean {
  if (!Number.isInteger(n)) return false;
  const q = Math.floor(n / 10);
  const i = n % 10;
  if (q >= 1 && q <= 4) return i >= 1 && i <= 8;
  if (q >= 5 && q <= 8) return i >= 1 && i <= 5;
  return false;
}

/** Digits only, PH style: "+63 917 123 4567" and "0917-123-4567" both become "09171234567". */
export function normalizeMobile(m: string | null | undefined): string {
  if (!m) return "";
  let d = m.replace(/\D/g, "");
  if (d.startsWith("63") && d.length === 12) d = `0${d.slice(2)}`;
  if (d.length === 10 && d.startsWith("9")) d = `0${d}`;
  return d;
}

export function normalizeName(first: string | null | undefined, last: string | null | undefined): string {
  return `${first ?? ""} ${last ?? ""}`.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Key used to flag duplicates (name + mobile). */
export function dupKey(first: string | null | undefined, last: string | null | undefined, mobile: string | null | undefined): string {
  return `${normalizeName(first, last)}|${normalizeMobile(mobile)}`;
}

/** Parse many common birthday formats into YYYY-MM-DD. Returns null when it cannot. */
export function parseLooseDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  if (isDate(s)) return s;
  let m = s.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/);
  if (m) return pad(m[1], m[2], m[3]);
  // PH default is month first: 03/25/1990
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    let [, a, b, y] = m;
    if (y.length === 2) y = (Number(y) > 30 ? "19" : "20") + y;
    if (Number(a) > 12 && Number(b) <= 12) [a, b] = [b, a]; // 25/03/1990
    return pad(y, a, b);
  }
  const t = Date.parse(s);
  if (!Number.isNaN(t)) {
    const d = new Date(t);
    return pad(String(d.getFullYear()), String(d.getMonth() + 1), String(d.getDate()));
  }
  return null;
}

function pad(y: string, m: string, d: string): string | null {
  const out = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return isDate(out) ? out : null;
}

export function parseSex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (["m", "male", "lalaki"].includes(s)) return "M";
  if (["f", "female", "babae"].includes(s)) return "F";
  return "Other";
}

export function parseBool(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  if (typeof raw !== "string") return false;
  return ["1", "y", "yes", "true", "oo", "x", "✓"].includes(raw.trim().toLowerCase());
}

export function isEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

/** One CSV cell. Guards against spreadsheet formula injection. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvRows(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
