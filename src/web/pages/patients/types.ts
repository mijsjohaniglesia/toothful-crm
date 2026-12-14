export interface Patient {
  id: number;
  first_name: string;
  last_name: string;
  birthday: string | null;
  sex: string | null;
  mobile: string | null;
  email: string | null;
  address: string | null;
  emergency_contact_name: string | null;
  emergency_contact_mobile: string | null;
  source: string | null;
  status: PatientStatus;
  recall_date: string | null;
  privacy_consent: number;
  privacy_consent_date: string | null;
  email_consent: number;
  email_unsubscribed_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type PatientStatus = "lead" | "active" | "recall_due" | "inactive";

export interface MedicalHistory {
  patient_id: number;
  allergies: string | null;
  conditions: string | null;
  medications: string | null;
  blood_pressure_note: string | null;
  alerts: string | null;
  updated_at: string | null;
}

export interface Procedure { tooth: number | null; surfaces: string | null; procedure: string; note: string | null }

export interface Visit {
  id: number;
  patient_id: number;
  appointment_id: number | null;
  visit_date: string;
  procedures: Procedure[];
  notes: string | null;
  fee: number | null;
  next_recall_date: string | null;
  created_at: string;
  chart_changes?: number;
  files?: number;
}

export interface ToothRecord {
  id: number;
  tooth: number;
  surface: Surface | null;
  condition: Condition;
  note: string | null;
  recorded_date: string;
  visit_id: number | null;
  visit_date?: string | null;
  created_at?: string;
}

export interface Attachment {
  id: number;
  patient_id: number;
  visit_id: number | null;
  visit_date?: string | null;
  file_name: string;
  file_type: string | null;
  size_bytes: number | null;
  caption: string | null;
  created_at: string;
}

export type Surface = "M" | "O" | "D" | "B" | "L";
export type Condition =
  | "caries" | "filled" | "crown" | "root_canal" | "missing" | "for_extraction"
  | "extracted" | "implant" | "bridge" | "sealant" | "healthy";

/** A chart change not saved yet. surface null = whole tooth. */
export interface ToothChange { tooth: number; surface: Surface | null; condition: Condition; note: string | null }

export const STATUS_LABEL: Record<PatientStatus, string> = {
  lead: "Lead", active: "Active", recall_due: "Recall due", inactive: "Inactive",
};
export const STATUS_TONE: Record<PatientStatus, "teal" | "red" | "amber" | "green" | "blue" | undefined> = {
  lead: "blue", active: "green", recall_due: "amber", inactive: undefined,
};
