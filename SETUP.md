# Setup guide

Do steps 1 to 3 first. Steps 4 to 7 are optional, and you can do them later in any order.

**Keep your keys safe.** Paste keys only into your own Toothful app. Do not paste them into a chat, a file or GitHub.

## 1. Cloudflare

1. Make an account at https://dash.cloudflare.com/sign-up, or log in.
2. Open **Workers & Pages** once. If Cloudflare asks, choose your `workers.dev` name.
3. Open **R2** and complete the checkout to turn it on. R2 has a free monthly amount. Read the prices on that page.

## 2. Install the app

You need Node.js 22 or newer and Git.

```bash
git clone https://github.com/mijsjohaniglesia/toothful-crm.git
cd toothful-crm
npm install
npx wrangler login
npx wrangler whoami
npm run setup
```

Approve the login in the browser. Check that `whoami` shows the correct account before you run the last command.

`npm run setup` creates the database and file storage, sets a random encryption key, and deploys the app. At the end it shows your app address. You can run it again if it stops.

**Your own GitHub copy (optional).** This makes a private copy for your changes. You need the [GitHub CLI](https://cli.github.com), logged in with `gh auth login`.

```bash
git remote rename origin upstream
gh repo create my-toothful --private --source . --push
```

**With the Deploy to Cloudflare button.** The button makes the GitHub copy, the database and the storage for you. When it asks for `APP_ENCRYPTION_KEY`, enter a long random value from your password manager, and keep a copy.

## 3. Create the login

1. Open your app address immediately. The first person who opens it creates the owner login.
2. Enter the dentist's name, email and password.
3. Enter the clinic details and hours.
4. Continue in the setup wizard, or click **Skip** for each service. You can open all of them later in **Settings**.

To add staff later, open **Settings → Staff → Add staff**. Select a role, then send the link to that person. The link works one time and ends after 7 days. For a forgotten staff password, open the person and click **New password link**.

Check the install:

```bash
npm run check -- https://your-app-address
```

## 4. OpenAI (chatbot)

1. Log in at https://platform.openai.com. API use is billed separately from ChatGPT.
2. Open **Billing** and add a payment method or credit: https://platform.openai.com/settings/organization/billing/overview
3. Set a monthly budget in the **Limits** page.
4. Open https://platform.openai.com/api-keys and create a key named `Toothful`. OpenAI shows it only once.
5. Paste it in Toothful → **Settings → OpenAI**. Click **Save and test**.
6. In Toothful → **Chatbot**, add your prices, services and common questions. Then try the test chat.

## 5. Facebook Messenger

You need a Facebook account that manages the clinic's Page. Use a Page that has no other chatbot.

### Create the Meta app

1. Open https://developers.facebook.com/apps/creation/. Register as a developer if Meta asks.
2. Enter the app name and your contact email.
3. Select the use case **Engage with customers on Messenger from Meta**.
4. Select a business portfolio. For a test, you can select that you do not want to connect one yet.
5. Review the last pages, accept the terms, and create the app.

### Connect the webhook

1. In the Meta app, open the Messenger use case, then its API settings. Find **Configure webhooks**.
2. In Toothful, open **Settings → Messenger**.
3. Copy the **Callback URL** and **Verify token** from Toothful to Meta.
4. Click **Verify and save** in Meta.

### Connect the Page

1. In the use case permissions, make sure these are added: `pages_messaging`, `pages_manage_metadata`, `pages_show_list`. Also add `pages_read_engagement`, so that Toothful can show the Page name.
2. In the Messenger API settings, click **Add Page** or **Connect**. A Facebook popup opens.
3. In the popup, tick the clinic's Page. Keep all the permissions on. Save.
4. On the row of that Page, subscribe to `messages`, `messaging_postbacks` and `message_echoes`.

### Save the keys

1. On the row of the Page, click **Generate** and copy the token.
2. Paste it in Toothful → **Settings → Messenger → Page access token**.
3. In Meta, open **App settings → Basic**. Show and copy the **App secret**.
4. Paste it in **App secret** in Toothful. The app refuses Facebook messages without it.
5. Click **Save and test**.

### Test

Use a personal Facebook account that has a role on the Meta app. Send a message to the Page. The message must show in the Toothful **Inbox**, and the bot must reply.

### Open it to the public

Before approval, Meta sends you messages only from people with a role on the app. To answer all customers:

1. In **App settings → Basic**, add an app icon, a privacy policy URL and data deletion instructions. The privacy policy must be a page of your own clinic.
2. Complete **Business Verification** for your business portfolio.
3. Ask for **Advanced Access** to `pages_messaging` in **App Review**. Follow the form, and record the test above as your video.
4. Publish the app after approval.

Meta decides how long this takes. Official pages: [Messenger use case](https://developers.facebook.com/docs/development/create-an-app/messenger-use-case/), [App Review](https://developers.facebook.com/docs/messenger-platform/app-review/), [access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels/).

### Problems

| Problem | Fix |
| --- | --- |
| "must be granted before impersonating a user's page" | The Page was not ticked in the popup. Click **Add Page**, select **Edit previous settings**, tick the Page, then generate a new token. |
| Error about `pages_read_engagement` | Add that permission, connect the Page again, then generate a new token. |
| You changed the permissions, but the error is the same | Old tokens keep old permissions. Generate a new token. |
| No message in the Inbox | Check the Page subscriptions, the app secret, and that the sender has a role on the app. |
| The message arrives, but there is no reply | Check **Chatbot → Where the bot answers**, and the OpenAI key. |

## 6. Email (Resend)

### Send

1. Log in at https://resend.com.
2. Open **Domains → Add Domain**. Enter a domain that you own. A subdomain such as `mail.yourclinic.com` is best.
3. Add the DNS records that Resend shows at your domain provider. In Cloudflare DNS, set CNAME records to **DNS only**.
4. Wait for the status **Verified**. It can take up to 72 hours.
5. Open **API Keys → Create API Key**. To send only, select **Sending access**. If you also want patient replies in the Inbox, select **Full access**.
6. In Toothful → **Settings → Email**, paste the key and enter **Send from**, for example `Smile Dental <hello@mail.yourclinic.com>`.
7. Click **Save and send test**. Check that the email arrives.

### Receive replies (optional)

1. In Resend, open **Emails → Receiving**. Copy your receiving address (`anything@<id>.resend.app`).
2. Paste it in **Receiving address** in Toothful.
3. In Resend, open **Webhooks → Add webhook**. Paste the **Endpoint URL** from Toothful. Select the event `email.received`.
4. Open the webhook and copy its signing secret. Paste it in **Webhook signing secret** in Toothful. The app refuses replies without it.
5. Save. Send an email from the Inbox to yourself, then reply to it. The reply must show in the same thread.

## 7. SMS (Movider)

1. Log in at https://movider.co and add credit.
2. Find the API key and API secret in the Movider dashboard.
3. Paste both in Toothful → **Settings → SMS**. Click **Save and test**.
4. Send one text from the Inbox to your own phone.

Patient replies need a two-way number. Ask Movider if it offers one in your country, and where to set the inbound callback URL. Paste the URL from **Settings → SMS** there. Keep that URL private. This reply path is not tested with a live Movider number.

## 8. Before real patients

- Read [SECURITY.md](SECURITY.md).
- Delete all test patients.
- Book one test appointment, mark it done, and add a visit.
- Import patients in **Patients → Import CSV**. The file `test/fixtures/patients-sample.csv` shows the columns.

## Update

Make a backup first (see SECURITY.md). In your folder, get the new code, then deploy:

```bash
git pull https://github.com/mijsjohaniglesia/toothful-crm.git main
npm install
npm run deploy
```

If you used the button, do this in a clone of your own GitHub copy, then push.
