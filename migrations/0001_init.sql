-- Toothful full schema. All times are ISO 8601 UTC strings unless the column name ends in _date
-- (YYYY-MM-DD, Manila calendar date). Booleans are INTEGER 0/1. IDs are INTEGER autoincrement.

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,          -- pbkdf2$<iterations>$<salt b64>$<hash b64>
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                  -- random token (sha256 stored, not raw)
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Key/value settings. Values are JSON text. Secret values are stored encrypted (see lib/crypto.ts)
-- with is_secret = 1 and are never returned in full by the API.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  is_secret INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  birthday TEXT,                        -- YYYY-MM-DD
  sex TEXT,                             -- 'M' | 'F' | 'Other'
  mobile TEXT,
  email TEXT,
  address TEXT,
  emergency_contact_name TEXT,
  emergency_contact_mobile TEXT,
  source TEXT,                          -- how they found the clinic
  status TEXT NOT NULL DEFAULT 'active',-- 'lead' | 'active' | 'recall_due' | 'inactive'
  recall_date TEXT,                     -- YYYY-MM-DD
  privacy_consent INTEGER NOT NULL DEFAULT 0,
  privacy_consent_date TEXT,
  email_consent INTEGER NOT NULL DEFAULT 0,
  email_unsubscribed_at TEXT,
  unsubscribe_token TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_patients_name ON patients(last_name, first_name);
CREATE INDEX idx_patients_mobile ON patients(mobile);
CREATE INDEX idx_patients_recall ON patients(recall_date);

CREATE TABLE medical_history (
  patient_id INTEGER PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  allergies TEXT,
  conditions TEXT,
  medications TEXT,
  blood_pressure_note TEXT,
  alerts TEXT,                          -- shown in red on the profile
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
  visit_date TEXT NOT NULL,             -- YYYY-MM-DD
  procedures TEXT,                      -- JSON array: [{tooth, surfaces, procedure, note}]
  notes TEXT,
  fee REAL,                             -- record only, no billing
  next_recall_date TEXT,                -- YYYY-MM-DD; copied to patients.recall_date
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_visits_patient ON visits(patient_id, visit_date);

-- Odontogram history: append-only. The current chart = latest row per (patient, tooth, surface).
CREATE TABLE tooth_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  visit_id INTEGER REFERENCES visits(id) ON DELETE SET NULL,
  tooth INTEGER NOT NULL,               -- FDI 11-48 adult, 51-85 child
  surface TEXT,                         -- 'M' | 'O' | 'D' | 'B' | 'L' | NULL = whole tooth
  condition TEXT NOT NULL,              -- caries | filled | crown | root_canal | missing | for_extraction
                                        -- | extracted | implant | bridge | sealant | healthy (clears)
  note TEXT,
  recorded_date TEXT NOT NULL,          -- YYYY-MM-DD
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_tooth_patient ON tooth_records(patient_id, tooth, surface, id);

CREATE TABLE attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  visit_id INTEGER REFERENCES visits(id) ON DELETE SET NULL,
  r2_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_type TEXT,                       -- MIME type
  size_bytes INTEGER,
  caption TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_attachments_patient ON attachments(patient_id);

CREATE TABLE appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL,              -- ISO UTC
  duration_min INTEGER NOT NULL DEFAULT 30,
  procedure TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'booked',-- booked | confirmed | done | no_show | cancelled
  status_changed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_appointments_start ON appointments(starts_at);
CREATE INDEX idx_appointments_patient ON appointments(patient_id);

CREATE TABLE leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT,
  mobile TEXT,
  email TEXT,
  messenger_id TEXT,                    -- Page-scoped user id (PSID)
  concern TEXT,
  stage TEXT NOT NULL DEFAULT 'new',    -- new | contacted | booked | showed | lost
  patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'messenger',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_leads_stage ON leads(stage);
CREATE INDEX idx_leads_messenger ON leads(messenger_id);

CREATE TABLE conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  messenger_id TEXT NOT NULL UNIQUE,
  display_name TEXT,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
  bot_paused INTEGER NOT NULL DEFAULT 0,
  paused_at TEXT,
  needs_reply INTEGER NOT NULL DEFAULT 0,
  handoff_reason TEXT,
  last_patient_message_at TEXT,
  last_message_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,                 -- patient | bot | dentist
  text TEXT NOT NULL,
  meta_message_id TEXT,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_messages_conv ON messages(conversation_id, id);

CREATE TABLE inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,               -- consumable | anesthetic | instrument | lab_material
  unit TEXT NOT NULL DEFAULT 'pc',
  quantity REAL NOT NULL DEFAULT 0,
  reorder_level REAL NOT NULL DEFAULT 0,
  supplier TEXT,
  cost_per_unit REAL,
  expiry_date TEXT,                     -- YYYY-MM-DD
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,              -- in | out
  quantity REAL NOT NULL,
  reason TEXT,
  moved_date TEXT NOT NULL,             -- YYYY-MM-DD
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_stock_item ON stock_movements(item_id, id);

CREATE TABLE email_templates (
  automation TEXT PRIMARY KEY,          -- appointment_reminder | appointment_reminder_2h | recall
                                        -- | recall_followup | post_treatment | no_show | lead_followup
                                        -- | birthday | promo | low_stock_digest | handoff_alert
  subject TEXT NOT NULL,
  body TEXT NOT NULL,                   -- plain text with {{merge_fields}}
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE email_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  automation TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,               -- e.g. 'appointment_reminder:appt:42' so cron never sends twice
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL,                 -- sent | mocked | failed | skipped
  error TEXT,
  provider_id TEXT,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_email_log_patient ON email_log(patient_id);
