/** Promo / newsletter segments. Pure: returns SQL pieces for a `patients p` query. Owned by session D. */

/** Patients we may email at all: real address, consent given, not unsubscribed. */
export const EMAILABLE_SQL =
  "p.email IS NOT NULL AND p.email LIKE '%_@_%.__%' AND p.email_consent = 1 AND p.email_unsubscribed_at IS NULL";

export const PATIENT_STATUSES = ["lead", "active", "recall_due", "inactive"] as const;
const STATUS_LABEL: Record<string, string> = { lead: "Lead", active: "Active", recall_due: "Recall due", inactive: "Inactive" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface Segment { where: string; params: (string | number)[]; label: string }

/**
 * all | recall_due | status:<lead|active|recall_due|inactive> | birthday_month:<1-12>
 * Returns null for anything else.
 */
export function parseSegment(seg: string | null | undefined): Segment | null {
  const s = (seg ?? "").trim();
  if (s === "all") return { where: EMAILABLE_SQL, params: [], label: "All patients who said yes to emails" };
  if (s === "recall_due") return { where: `${EMAILABLE_SQL} AND p.status = ?`, params: ["recall_due"], label: "Patients due for recall" };
  const st = /^status:(\w+)$/.exec(s);
  if (st && (PATIENT_STATUSES as readonly string[]).includes(st[1])) {
    return { where: `${EMAILABLE_SQL} AND p.status = ?`, params: [st[1]], label: `Status: ${STATUS_LABEL[st[1]]}` };
  }
  const bm = /^birthday_month:(\d{1,2})$/.exec(s);
  if (bm) {
    const m = Number(bm[1]);
    if (m >= 1 && m <= 12) {
      return {
        where: `${EMAILABLE_SQL} AND substr(p.birthday, 6, 2) = ?`, params: [String(m).padStart(2, "0")],
        label: `Birthday in ${MONTHS[m - 1]}`,
      };
    }
  }
  return null;
}
