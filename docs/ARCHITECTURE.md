# Code map

One Cloudflare Worker (Hono, `src/worker`) serves the API and a React + Vite app (`src/web`). Data is in D1 (`DB`) and files are in R2 (`FILES`).

## Worker

| Path | What |
| --- | --- |
| `src/worker/index.ts` | Routes, web app manifest, cron groups |
| `src/worker/modules/core.ts` | Login, setup wizard, settings, dashboard |
| `src/shared/roles.ts` | Staff roles and the API routes each role can use |
| `src/worker/modules/staff.ts` | Staff accounts and password links |
| `src/worker/modules/*.ts` | One file for each feature |
| `src/worker/adapters/*.ts` | OpenAI, Messenger, Resend, Movider. With no key, each one runs in test mode. |
| `src/worker/lib/*.ts` | Encryption, sessions, settings, time, helpers |
| `migrations/` | Database schema. Add new files. Never change an old one. |

Each feature module exports:

- `routes`: mounted at `/api/<name>`, behind the login.
- `publicRoutes`: mounted at `/`, with no login. Use full paths, for example `/webhooks/messenger`.
- `cron(env, now)`: must be safe to run twice.

## Rules

- Times are ISO UTC in `*_at` columns and Manila `YYYY-MM-DD` in `*_date` columns. Use `lib/time.ts`.
- Read settings with `getSetting` and keys with `getSecret`. Never return a key in an API answer.
- A new API route is for the owner only. To open it to staff, add it to `RULES` in `src/shared/roles.ts` and to `test/roles.test.ts`.
- For a user error, call `badRequest("Short message")`.
- Two cron triggers split the work, because each run has its own D1 query limit. Keep each module cron small.

## Feature contracts

- **Patients:** saving a visit copies `next_recall_date` to the patient's `recall_date` and sets the status to `active`. The cron sets `recall_due` when the date arrives.
- **Calendar:** marking an appointment `done` opens the new visit form. Booking a patient that came from a lead moves the lead to `booked`, and `done` moves it to `showed`. `no_show` sets only the status. The email cron sends the follow-up.
- **Stock:** low stock is `quantity <= reorder_level`. Expiring is 30 days or less. One alert email goes out each day, at or after 08:00 Manila time.
- **Emails:** patients with no consent, or who unsubscribed, get no automated email. Each one has an unsubscribe link. `dedupe_key` in `email_log` stops double sends.
- **Chatbot:** it answers questions and saves leads. It never books. A reply from the dentist pauses the bot, and the bot starts again after 24 hours.

## Run the cron locally

With `npm run dev` running:

```bash
curl "http://localhost:8790/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
curl "http://localhost:8790/cdn-cgi/handler/scheduled?cron=2-59/5+*+*+*+*"
```
