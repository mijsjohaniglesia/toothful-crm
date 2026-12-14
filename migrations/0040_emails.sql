-- Session D (emails). Promo campaigns, lead unsubscribe tokens, small key/value state.

-- One row per hand-sent promo or newsletter. Recipients are queued in email_log (status 'queued')
-- with dedupe_key 'promo:<campaign id>:patient:<patient id>' and sent by the cron in small batches.
CREATE TABLE email_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  segment TEXT NOT NULL,                -- all | recall_due | status:<status> | birthday_month:<1-12>
  subject TEXT NOT NULL,
  body TEXT NOT NULL,                   -- plain text with {{merge_fields}}
  total INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

ALTER TABLE email_log ADD COLUMN campaign_id INTEGER REFERENCES email_campaigns(id) ON DELETE SET NULL;
CREATE INDEX idx_email_log_status ON email_log(status, id);
CREATE INDEX idx_email_log_sent ON email_log(sent_at);

-- Unsubscribe tokens for people who are not patients (leads). Patients use patients.unsubscribe_token.
CREATE TABLE email_suppressions (
  email TEXT PRIMARY KEY,               -- lower-case
  token TEXT NOT NULL UNIQUE,
  unsubscribed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Small state for the emails module, e.g. 'base_url' (the app's public origin, used in unsubscribe links).
CREATE TABLE email_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
