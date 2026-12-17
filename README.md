# Chating: one inbox for Facebook Messenger and Telegram

A Next.js app that pulls chats from **Facebook Messenger** and **Telegram** into one inbox.
You can read and reply in one place. Each reply goes back through the app the message came from.

## Run it

```powershell
npm install
copy .env.example .env.local
npm run dev
```

`.env.local` needs an `AUTH_SECRET` (32+ random characters). Generate one with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Open http://localhost:3000. On the first run you'll be asked to **create your account**.
Until you connect a platform you'll see **sample chats**.
They reply on their own, so you can try the inbox right away.

## Dashboard (`/dashboard`)

Open it with the bar-chart icon in the left bar. It's available to every signed-in user.
One filter row (period 7/30/90 days, platform, sample chats on or off) applies to everything on the page:

- **Stat tiles:** received, sent (plus failed sends), active chats, median reply time, reply rate and unread now.
  Each one is compared with the previous period of the same length.
- **Messages per day:** bars stacked by platform, with a tooltip on hover or keyboard focus. "Show as table" lists the numbers.
- **Busiest times:** a weekday × hour heatmap in your time zone, plus the three busiest slots.
- **Most active chats:** click one to open it in the inbox.

The page refreshes by itself when new messages arrive. Telegram's "Saved Messages" is left out of the stats.

## Admin page (`/admin`)

The first account is the **admin**. Admins see a shield icon in the left bar that opens `/admin`.

- **API apps:** enter the Telegram API ID/hash, the Meta App ID/secret, a bot token, the Public URL and similar settings, without touching `.env.local`.
  - Values saved here take priority over `.env.local`. **saved · reset** goes back to the `.env.local` value.
  - Saved values are stored encrypted, and secrets are never shown again (only the last 4 characters).
  - **Test connection** checks the values against Telegram or Facebook.
  - Changes apply right away. The bot reconnects by itself, so no restart is needed.
  - `AUTH_SECRET` and `SETUP_CODE` stay in `.env.local`, because the app needs them before anyone can sign in.
- **Users:** add people with a temporary password, switch them between **Admin** and **Member**, reset passwords (this signs them out everywhere) or delete them.
  You can't delete or demote yourself, and there is always at least one admin.
  Each member shows their plan ("Trial, 2 days left", "Paid until 12 Jan 2027", "Lifetime", "Expired"); **Change plan** gives time (+3 days, +1/3/6/12 months), lifetime, or ends access now.
- **Billing:** whether member payments are set up (and what to add), and every payment: time, member, plan, amount, status and the AnajakPay transaction id. See [Member plans](#member-plans-anajakpay-khqr).

Everyone connects their own Telegram accounts and Facebook Pages (Settings) and sees only those chats, plus sample chats. A new member starts with an empty inbox.
Admins see every chat, including the Telegram bot's (the bot is set up for the whole app), and can filter the inbox and dashboard by person.
An account or Page belongs to whoever connected it; only they or an admin can sign it out. Accounts and Pages connected before this was recorded belong to the first admin.

## Connect your Telegram account (QR code or phone number)

1. Go to https://my.telegram.org, sign in, and open **API development tools**. Create an app (any name).
2. Enter **api_id** and **api_hash** in **Admin → API apps** and press **Test connection**. You can also put them in `.env.local` as `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`.
3. In the app, open **Settings → Telegram account** and either:
   - **QR code:** on your phone, open Telegram → Settings → Devices → **Link Desktop Device** and scan the code, or
   - **Phone number:** enter your number, then the code Telegram sends you.
   If you use two-step verification, you'll also be asked for your cloud password.

Your recent chats (private, groups, channels) are imported, and new messages arrive while an inbox is open (it checks every few seconds).
Opening a chat loads its last 50 messages, and replies are sent as you. Reading a chat here marks it read on Telegram too.
The session is stored **encrypted** (in `data/db.json`, or MongoDB on Vercel), using a key derived from `AUTH_SECRET`. End it from Settings or from Telegram → Settings → Devices.

> Telegram's terms allow this kind of third-party client.
> Don't use it to send bulk or unsolicited messages, because Telegram may limit or ban the account.

### Telegram bot (optional)

You can still connect a bot from @BotFather with `TELEGRAM_BOT_TOKEN`. Its chats appear marked **bot**.
On localhost it uses long polling. In production set `TELEGRAM_MODE=webhook` and `PUBLIC_URL` (on Vercel webhook mode is always used).
Webhook calls must carry a secret: `TELEGRAM_WEBHOOK_SECRET`, or, if you leave it empty, one derived from `AUTH_SECRET` and the bot token.
If the same bot token is used by a copy on Vercel, the PC copy doesn't take its messages over when it starts; use a separate bot for the PC.

## Connect Facebook Messenger ("Continue with Facebook")

Meta has no API for personal Messenger inboxes. You can connect the **Facebook Pages** you manage.

1. Create an app at https://developers.facebook.com (type *Business*). Add the **Messenger** and **Facebook Login for Business** products.
2. Copy **App ID** and **App secret** (Settings → Basic) into **Admin → API apps**, or into `MESSENGER_APP_ID` and `MESSENGER_APP_SECRET` in `.env.local`.
3. In Facebook Login → Settings, add `http://localhost:3000/api/messenger/callback` to **Valid OAuth Redirect URIs**.
   In production use `https://<PUBLIC_URL>/api/messenger/callback`.
4. In the app, open **Settings → Continue with Facebook** and pick your Pages.
   The app stores each Page token (encrypted), subscribes the Page to webhooks, and imports the 25 most recent conversations.
5. **For live messages** (one-time setup): in the Meta app → Messenger → Webhooks, set the callback URL to `https://<public-url>/api/webhooks/messenger`.
   It must be public HTTPS, for example with `ngrok http 3000` and `PUBLIC_URL`. Set the verify token to `MESSENGER_VERIFY_TOKEN`.

While the Meta app is in *Development* mode this works for people with a role on the app.
Other people need Meta's App Review for `pages_messaging`. Pages can reply within 24 hours of the person's last message.
You can also skip Facebook Login and set one `MESSENGER_PAGE_ACCESS_TOKEN` instead.

## Member plans (AnajakPay KHQR)

Members pay for the app with **KHQR** (ABA or any Cambodian bank app) through [AnajakPay](https://anajakpay.com). **Admins always have full access, free.**

| Plan | Price (USD) |
| --- | --- |
| Free trial | 3 days |
| 1 month | $5 |
| 3 months | $13 |
| 6 months | $24 |
| 12 months | $45 (best value) |
| Lifetime | $99 |

- A new member's trial runs for 3 days from when their account was created. Members who existed before plans were added get 3 days from the first time the app sees them.
- Months are calendar months, added after the current paid time (paying early stacks) or from now. Days left in a free trial aren't added to a paid plan (time an admin gives does go after the trial). Lifetime never ends. Nothing renews by itself.
- When the trial or plan ends, the member's **chats lock** until they pay: the inbox and dashboard show the plans instead, and every chat API answers `402 {"error":"subscription_required"}`.
  They can still sign in, see their plan, pay, edit their profile and password, sign out, sign out / disconnect accounts, and "Check & fix" a Page they already have. Their Telegram accounts and Pages **stay connected and keep syncing**, so nothing is lost; they can't connect new ones until they pay.
  Pages receive messages through Meta's webhook as usual. Telegram accounts sync while any inbox is open, and the lock screen nudges the sync too; on Vercel there's no background process, so if nobody has the app open, a locked member's Telegram messages are fetched the next time someone does (recent chats only).
- Paying: **Plan** (left menu or phone bar) → pick a plan → a KHQR code with a 3-minute countdown. Scan it with ABA or any bank app (on the same phone: **Download QR**, then scan it from your photos in the bank app). The page notices the payment by itself and unlocks without a reload. If the page was closed or reloaded in between (common on phones when switching to the bank app), the plans screen checks that member's recent payments again when it opens, so a payment whose callback never arrived is still found. Admins can also press **Check with AnajakPay** on a payment in Admin → Billing.
- Members see a status pill in Settings and a note in the inbox when 2 days or less are left.

**Setup:**

1. In **Admin → Billing → AnajakPay keys**, enter your merchant profile ID (32 characters) and secret key. They're stored encrypted (like the other app keys), never shown again, and work right away. Alternatively set `ANAJAKPAY_PROFILE_ID` and `ANAJAKPAY_SECRET` in the server's environment (`.env.local` or Vercel); a value saved in Admin wins.
2. In the AnajakPay dashboard (<https://dashboard.anajakpay.com/settings>) set the **Global Webhook URL** to `<PUBLIC_URL>/api/billing/callback` (Admin → Billing shows the exact address with a Copy button). It must be public HTTPS. The same address is also sent with each payment as its `success_url`. Leave the dashboard's custom **Webhook Payload** template empty: the app expects AnajakPay's standard callback body.
3. Admin → Billing should now say "Payments are set up".

Until both variables are set, members see "Payments aren't set up yet. Ask an admin." (trials and time given by an admin still work).

How it's kept safe: prices live only on the server (`lib/billing.ts`); the browser sends a plan id, never an amount. Each payment has a random, unguessable transaction id. The callback is accepted only with a valid hash (made with your secret key), a payment in another currency or for less than the plan's price is recorded as **underpaid** and grants nothing, and each payment adds its time exactly once even when the callback and the status check arrive together. AnajakPay allows 50 requests a minute per merchant: the app stays under that, honours `Retry-After`, and lets a member make at most 5 QR codes in 10 minutes. Payments a status check marked paid but a later callback disagrees with (another currency or amount), or a payment made while the member already had lifetime access, are flagged **Needs a look** in Admin → Billing (a refund may be due).

## Login

- Email and password login. Passwords are hashed with scrypt.
- Sessions are signed, HttpOnly, SameSite=Lax cookies that last 30 days.
- `proxy.ts` sends anyone without a valid session to `/login`, or answers 401 for API calls.
  Each API route checks the session again too.
- The **first account** can only be created from `http://localhost` on the server itself.
  If the app is reachable from the internet before you've made it (always on Vercel), set `SETUP_CODE` and enter that code on the setup screen.
  After one account exists, setup is turned off.
- Changing your password (Settings → Change password) signs out every other device.
- More than 10 sign-in attempts in 15 minutes (per IP or per account) are refused until the 15 minutes are over.
- The payment callback (`/api/billing/callback`) is public too; it only accepts calls signed with the AnajakPay secret key.
- Webhook URLs (`/api/webhooks/*`) stay public, because Telegram and Meta must reach them. They're protected by their own secrets
  (Telegram: the webhook secret; Messenger: signatures checked with the App secret, required on Vercel).
- Forgot your password? Stop the app, delete the `users` entry from `data/db.json` (on Vercel: the `users` collection in MongoDB), and restart to create the account again.

## Deploy to Vercel

The same code runs on Vercel. There the disk is read-only and requests are spread over short-lived
instances, so data goes to **MongoDB** and files to a **private Vercel Blob** store.
If a required variable is missing, the login page says which one (nothing falls back to the disk).

1. Import the repository in Vercel (or `npx vercel link`, then `npx vercel --prod`).
2. **Storage:**
   - MongoDB: add the **MongoDB Atlas** integration (it sets `MONGODB_URI`), or paste your own connection string.
     In Atlas → **Network Access**, allow `0.0.0.0/0`: Vercel's addresses change.
   - Blob: **Storage → Create → Blob**, access **Private**, connect it to the project and tick
     **"Add a read-write token environment variable"** (`BLOB_READ_WRITE_TOKEN`).
3. **Environment variables** (Project → Settings → Environment Variables), for **Production and Preview**:

   | Variable | |
   | --- | --- |
   | `MONGODB_URI` | Required. `MONGODB_DB` is optional (default `chating`). |
   | `BLOB_READ_WRITE_TOKEN` | Required. From a **private** Blob store. |
   | `AUTH_SECRET` | Required, 32+ random characters. Use the PC's value if you move data from it. |
   | `SETUP_CODE` | Required to create the first account (any secret phrase; enter it on the setup screen). |
   | `PUBLIC_URL` | Your production address, e.g. `https://chating.vercel.app`. Needed for the bot webhook and Facebook Login. |
   | API keys | `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_BOT_TOKEN`, `MESSENGER_*`: here, or later on `/admin`. |
   | `ANAJAKPAY_PROFILE_ID`, `ANAJAKPAY_SECRET` | Optional: member payments (see [Member plans](#member-plans-anajakpay-khqr)). |

   `TELEGRAM_WEBHOOK_SECRET` is optional (derived from `AUTH_SECRET` when empty). To receive Messenger messages, `MESSENGER_APP_SECRET` is required on Vercel.
4. **Redeploy** after changing variables (they apply to new deployments only).
5. Open the site, create the account with the setup code, then connect Telegram / Facebook as above.
   Point the Meta webhook at `https://<PUBLIC_URL>/api/webhooks/messenger` and the Facebook Login redirect at `https://<PUBLIC_URL>/api/messenger/callback`.

**Moving from this PC:** with the PC app stopped, run `node scripts/migrate-to-mongo.mjs .env.vercel --forget-telegram`
(a file containing `MONGODB_URI`). It copies users, saved settings and the Telegram login. Use the same `AUTH_SECRET` on Vercel.
Use only one copy with your Telegram account at a time, and a separate bot token for the PC.

Notes:
- Uploads go from the browser straight to Blob storage (Vercel refuses request bodies over 4.5 MB); an upload that is never sent is deleted after a day.
- There's no always-on process on Vercel: open inboxes check for news every few seconds, and that also fetches new Telegram messages.
- The free plans (Vercel Hobby, Blob, Atlas M0) are enough for a small team. Each open inbox makes a request every few seconds.

## Deploy to cPanel (Passenger)

On cPanel hosting that runs Node.js apps with Passenger, the app keeps everything on the server, like on a PC:
`data/db.json` plus stored files, no MongoDB or Blob. Next.js 16 can't be *built* on servers with glibc older
than 2.29 (common on cPanel), so `scripts/deploy-cpanel.sh` builds on your computer and uploads the result.

One-time setup, over SSH (replace `<user>` and `<your-domain>`):
1. Node.js 20+ on the server, e.g. unpacked in `~/nodejs` (the script uses `~/nodejs/bin/node`, else `node` on the PATH).
2. A (sub)domain in cPanel, e.g. `chats.example.com` with document root `~/<your-domain>`, and an SSL certificate (AutoSSL).
3. `mkdir -m 700 ~/chating-data`. To bring data from Vercel, run `node scripts/cloud-to-files.mjs <file with MONGODB_URI and BLOB_READ_WRITE_TOKEN> <folder>` on your computer and upload that folder's contents into it.
4. Deploy once (below), then create `~/chating-app/.env` (`chmod 600`):
   `AUTH_SECRET=` (the value used before, if you move data), `PUBLIC_URL=https://<your-domain>`, and any of the variables above.
   Don't set `MONGODB_URI` or `BLOB_READ_WRITE_TOKEN` here.
5. `~/<your-domain>/.htaccess`:
   ```apache
   RewriteEngine On
   RewriteCond %{HTTPS} off
   RewriteCond %{REQUEST_URI} !^/\.well-known/
   RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]

   PassengerEnabled on
   PassengerAppType node
   PassengerStartupFile start.js
   PassengerAppRoot /home/<user>/chating-app
   PassengerNodejs /home/<user>/nodejs/bin/node
   PassengerAppEnv production
   PassengerFriendlyErrorPages off
   ```
6. Point the Telegram bot webhook and Meta (domains, Login redirect, webhook) at the new address, as in the sections above.

Deploy or update (from Git Bash or any Unix shell, a committed version):
```bash
CHATING_SSH=<user>@<ssh host> CHATING_SSH_KEY=~/.ssh/<key> scripts/deploy-cpanel.sh   # [git ref], default HEAD
```
It builds, uploads, test-starts the new version with empty data, then swaps it in (`~/chating-app.previous` keeps the
old one) and restarts the app. Leases are files in `~/chating-data/leases`, so even when Passenger briefly runs two
copies, only one uses a Telegram login at a time.

## How it works

```
Telegram bot ──(polling / webhook)──┐
Messenger ─────(webhook)────────────┼─► lib/ingest.ts ─► lib/store.ts (data/db.json or MongoDB)
Telegram account ─(sync while an inbox polls)┘     │
                                                   └─► lib/events.ts (numbered event log) ─► GET /api/updates ─► browser
browser ─► POST /api/conversations/:id/messages ─► lib/send.ts ─► Telegram / Graph API
```

| Path | What it does |
| --- | --- |
| `lib/platforms/telegram-user.ts` | Your Telegram account (GramJS): QR / phone login, sync, history, send |
| `lib/platforms/telegram.ts` | Telegram Bot API: parse updates, send, long polling or webhook setup |
| `lib/platforms/messenger.ts` | Messenger Platform: Facebook Login for Pages, webhook verification, signature check, send |
| `lib/config.ts`, `app/admin`, `app/api/admin/*` | Admin page: editable API settings, connection tests, users and roles |
| `lib/secure.ts` | Encrypts the stored Telegram session, Page tokens and saved settings |
| `lib/ingest.ts` | Normalizes every incoming message, drops duplicates, updates unread counts |
| `lib/send.ts` | Sends a reply through the conversation's platform and tracks sending, sent or failed |
| `lib/store.ts` | Storage: `data/db.json` on one machine (`store-file.ts`), MongoDB on Vercel (`store-mongo.ts`) |
| `lib/files.ts` | Stored files: `data/` on one machine, private Vercel Blob on Vercel |
| `lib/deploy-env.ts` | Checks the settings Vercel needs |
| `lib/demo.ts` | Sample chats (`DEMO_MODE`) |
| `lib/billing.ts`, `app/api/billing/*`, `components/Plans.tsx` | Member plans: prices, trial, access checks (`requireActiveUser`), AnajakPay KHQR payments and callback |
| `lib/events.ts`, `app/api/updates` | Live updates: a shared event log the inbox polls |
| `app/api/webhooks/*` | Webhook endpoints for Telegram and Messenger |
| `components/Inbox.tsx` | The inbox UI |
| `lib/auth.ts`, `lib/session.ts`, `proxy.ts` | Login, sessions, route protection |
| `app/login`, `app/api/auth/*` | Login / first-account setup page and auth API |

## Before going to production

- On one machine, the JSON store is built for **one server process**. For anything bigger, deploy to Vercel (above): MongoDB and Blob storage are used there.
- Serve the app over **HTTPS** so session cookies are marked `Secure` (`npm run build && npm start` sets that).
- Set `MESSENGER_APP_SECRET` so forged Messenger webhook calls are rejected (on Vercel they are refused without it).
- Changing `AUTH_SECRET` makes the stored Telegram session, Page tokens and saved settings unreadable. Reconnect and save them again afterwards.
