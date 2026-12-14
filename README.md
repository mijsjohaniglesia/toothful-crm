# Toothful CRM

Open source CRM for a solo dental clinic. It runs on your own Cloudflare account, with your own API keys. Claude Code or Codex can do the setup with you on screen.

![Today page on a computer](docs/images/desktop-today.jpg)

| Today | Calendar | Inbox | Tooth chart |
| --- | --- | --- | --- |
| ![Today](docs/images/phone-1-today.jpg) | ![Calendar](docs/images/phone-2-calendar.jpg) | ![Inbox](docs/images/phone-3-inbox-chat.jpg) | ![Tooth chart](docs/images/phone-4-patient-chart.jpg) |

## Features

- Patient records with a tooth chart (FDI numbers, adult and child) and visit history
- Calendar and appointments
- One inbox for Facebook Messenger, SMS and email
- AI chatbot that answers questions and saves leads. You choose auto, draft or off for each channel.
- Recall, reminder and follow-up emails
- Stock list with low stock and expiry alerts
- CSV patient import
- Staff logins with three roles
- Phone layout that installs like an app

## Staff roles

The dentist is the owner and adds staff in **Settings → Staff**. Each person gets a link to set their own password.

| | Owner | Associate dentist | Dental assistant | Secretary |
| --- | --- | --- | --- | --- |
| Calendar, patient profiles and medical history, stock | Yes | Yes | Yes | Yes |
| Tooth chart, visits, patient files | Yes | Yes | Yes | No |
| Inbox, leads | Yes | Yes | No | Yes |
| Settings, API keys, staff, emails, chatbot | Yes | No | No | No |
| Import or export patients, delete patients or files | Yes | No | No | No |

## Set up with Claude Code or Codex

You need a computer with [Node.js 22 or newer](https://nodejs.org), [Git](https://git-scm.com), and Claude Code or Codex.

1. Open Claude Code or Codex in an empty folder.
2. Paste this:

```text
Set up https://github.com/mijsjohaniglesia/toothful-crm for me. Clone it, read AGENTS.md, then follow it step by step.
```

The assistant opens each website and does the setup steps. You log in, accept terms, and paste the keys into your own Toothful app. Never paste a key into the chat.

In Claude Code, you can also open the cloned folder and type `/setup-toothful`.

## Set up without an assistant

Follow [SETUP.md](SETUP.md), or use the button and continue at step 3 of SETUP.md.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mijsjohaniglesia/toothful-crm)

## Accounts

| Account | Used for | Needed? |
| --- | --- | --- |
| Cloudflare | Hosting, database, files | Yes |
| GitHub | Your own copy of the code | For the button, or to save your changes |
| OpenAI | Chatbot replies | Optional |
| Meta for Developers | Facebook Messenger | Optional |
| Resend | Email | Optional |
| Movider | SMS | Optional |

Each service bills you directly. A service with no key stays in test mode: the app saves the message and does not send it.

## Limits

- One clinic for each install.
- Time zone is Asia/Manila. Mobile number rules are for the Philippines.
- Meta must approve your app before the bot can answer the public. Before that, it answers only people with a role on your Meta app.
- Replies by SMS need a two-way number from Movider. This path is not tested with a live number.

## Develop

```bash
npm install
npm run db:migrate:local
npm run dev
```

Open http://localhost:8790. Checks: `npm run typecheck` and `npm test`. Code map: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Patient data

You are responsible for the patient data in your install. In the Philippines, the Data Privacy Act (RA 10173) applies. Read [SECURITY.md](SECURITY.md) before you add real patients.

## License

[MIT](LICENSE)
