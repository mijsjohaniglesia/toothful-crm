/** RFC 4180 CSV parser: quoted fields, "" escapes, CRLF/LF, commas or semicolons or tabs. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const counts = { ",": 0, ";": 0, "\t": 0 } as Record<string, number>;
  let inQ = false;
  for (const ch of firstLine) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === delim) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export const TARGETS = [
  { key: "full_name", label: "Full name (one column)", syn: ["full name", "name", "patient name", "patient", "pangalan", "fullname"] },
  { key: "first_name", label: "First name", syn: ["first name", "firstname", "given name", "first"] },
  { key: "last_name", label: "Last name", syn: ["last name", "lastname", "surname", "family name", "last apelyido", "apelyido"] },
  { key: "birthday", label: "Birthday", syn: ["birthday", "birthdate", "birth date", "date of birth", "dob", "bday", "kaarawan"] },
  { key: "sex", label: "Sex", syn: ["sex", "gender", "kasarian"] },
  { key: "mobile", label: "Mobile", syn: ["mobile", "mobile number", "cellphone", "cell", "phone", "contact", "contact number", "cp", "cp no", "number"] },
  { key: "email", label: "Email", syn: ["email", "e-mail", "email address"] },
  { key: "address", label: "Address", syn: ["address", "home address", "tirahan"] },
  { key: "emergency_contact_name", label: "Emergency contact name", syn: ["emergency contact", "emergency contact name", "contact person", "guardian"] },
  { key: "emergency_contact_mobile", label: "Emergency contact mobile", syn: ["emergency contact mobile", "emergency number", "emergency contact number", "guardian number"] },
  { key: "source", label: "How they found the clinic", syn: ["source", "how did you find us", "referred by", "referral", "found us"] },
  { key: "recall_date", label: "Next recall date", syn: ["recall", "recall date", "next recall", "next visit", "next appointment"] },
  { key: "allergies", label: "Allergies", syn: ["allergies", "allergy"] },
  { key: "conditions", label: "Medical conditions", syn: ["conditions", "medical conditions", "medical history", "illness"] },
  { key: "medications", label: "Medications", syn: ["medications", "medication", "medicines", "maintenance"] },
  { key: "alerts", label: "Medical alert", syn: ["alert", "alerts", "medical alert", "warning"] },
  { key: "notes", label: "Notes", syn: ["notes", "remarks", "note", "comments"] },
  { key: "privacy_consent", label: "Data privacy consent (yes/no)", syn: ["consent", "privacy consent", "data privacy", "data privacy consent"] },
  { key: "email_consent", label: "Email consent (yes/no)", syn: ["email consent", "email ok", "subscribe", "newsletter"] },
] as const;
export type TargetKey = (typeof TARGETS)[number]["key"];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Best guess: header index per target, or -1. Each header is used once. */
export function guessMapping(headers: string[]): Record<TargetKey, number> {
  const out = {} as Record<TargetKey, number>;
  const used = new Set<number>();
  const hs = headers.map(norm);
  // Exact synonym matches first, then "contains" matches.
  for (const pass of ["exact", "contains"] as const) {
    for (const t of TARGETS) {
      if (out[t.key] !== undefined && out[t.key] >= 0) continue;
      if (pass === "contains" && t.key === "full_name" && out.first_name >= 0 && out.last_name >= 0) continue;
      const idx = hs.findIndex((h, i) => !used.has(i) && t.syn.some((s) => (pass === "exact" ? h === norm(s) : h.includes(norm(s)) && norm(s).length > 3)));
      out[t.key] = idx;
      if (idx >= 0) used.add(idx);
    }
  }
  // Full name only when first/last are not both present.
  if (out.first_name >= 0 && out.last_name >= 0) out.full_name = -1;
  return out;
}
