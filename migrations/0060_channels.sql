-- One inbox for every channel: Messenger, SMS (Movider) and email (Resend).
-- conversations.messenger_id stays the unique thread key:
--   Messenger PSID | 'sms:<63XXXXXXXXXX>' | 'email:<lower-case address>' | 'test:<token>'.
ALTER TABLE conversations ADD COLUMN channel TEXT NOT NULL DEFAULT 'messenger'; -- messenger | sms | email
ALTER TABLE conversations ADD COLUMN address TEXT;                               -- mobile (63...) or email for sms/email
ALTER TABLE conversations ADD COLUMN draft_text TEXT;                            -- bot reply waiting for approval (draft mode)
CREATE INDEX idx_conversations_channel ON conversations(channel, last_message_at);

ALTER TABLE messages ADD COLUMN subject TEXT;  -- email subject
ALTER TABLE messages ADD COLUMN status TEXT;   -- outgoing only: sent | mocked | failed
