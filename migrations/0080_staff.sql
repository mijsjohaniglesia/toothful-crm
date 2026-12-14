-- Staff accounts. The account that exists before this migration is the owner.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'secretary';
ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN invite_hash TEXT;
ALTER TABLE users ADD COLUMN invite_expires_at TEXT;
UPDATE users SET role = 'owner' WHERE id = (SELECT MIN(id) FROM users);
CREATE UNIQUE INDEX idx_users_one_owner ON users(role) WHERE role = 'owner';
CREATE UNIQUE INDEX idx_users_invite ON users(invite_hash) WHERE invite_hash IS NOT NULL;
