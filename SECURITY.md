# Security

## How it works

- Patient data is in your own D1 database. Files are in your own R2 bucket.
- API keys are encrypted (AES-GCM) before they are saved. The app shows only the last 4 characters.
- The encryption key is the Worker secret `APP_ENCRYPTION_KEY`. If it is not set, the app makes a key and keeps it in the same database. That is weaker, so set the secret before you save any API key.
- Passwords are hashed with PBKDF2. Sessions last 30 days.
- The server checks the staff role on each request. A route that is not listed for staff is open only to the owner.
- Staff links are stored as a hash, work one time and end after 7 days.
- The app does not keep a log of which staff member changed a record.
- Messenger and email webhooks need a valid signature. The SMS webhook uses a private random URL.

## What you must do

- Create the dentist login immediately after you deploy. The first visitor becomes the owner.
- Give each staff member their own login. Do not share passwords. Turn off the login on the day a person leaves.
- Use a long, unique password. After 10 failed logins in 15 minutes, the app blocks that network until the 15 minutes end. The app has no two-step login. For more protection, add Cloudflare Access. Do not put Access in front of `/webhooks/*` or `/api/public/*`.
- Turn on two-step login for your Cloudflare, GitHub, Meta, OpenAI and Resend accounts.
- Do not change `APP_ENCRYPTION_KEY`. If you change it, you must paste all API keys again.
- Make backups: `npx wrangler d1 export DB --remote --output backup.sql`. The file has patient data. Do not put it in the repo.
- When the AI chatbot is on, patient messages go to OpenAI. Tell your patients in your privacy notice.

## Report a problem

Use **Security → Report a vulnerability** on GitHub. Do not open a public issue, and do not include patient data.
