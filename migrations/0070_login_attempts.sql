-- Login attempts per network address. Rows are removed on a correct login or when they expire.
CREATE TABLE login_attempts (
  client TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  reset_at TEXT NOT NULL
);
