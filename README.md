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

Members can read and reply in the shared inbox. Only admins can connect or disconnect Telegram and Facebook accounts.

## Connect your Telegram account (QR code or phone number)

1. Go to https://my.telegram.org, sign in, and open **API development tools**. Create an app (any name).
2. Enter **api_id** and **api_hash** in **Admin → API apps** and press **Test connection**. You can also put them in `.env.local` as `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`.
3. In the app, open **Settings → Telegram account** and either:
   - **QR code:** on your phone, open Telegram → Settings → Devices → **Link Desktop Device** and scan the code, or
   - **Phone number:** enter your number, then the code Telegram sends you.
   If you use two-step verification, you'll also be asked for your cloud password.

Your recent chats (private, groups, channels) are imported, and new messages arrive live.
Opening a chat loads its last 50 messages, and replies are sent as you. Reading a chat here marks it read on Telegram too.
The session is stored **encrypted** in `data/db.json`, using a key derived from `AUTH_SECRET`. End it from Settings or from Telegram → Settings → Devices.

> Telegram's terms allow this kind of third-party client.
> Don't use it to send bulk or unsolicited messages, because Telegram may limit or ban the account.

### Telegram bot (optional)

You can still connect a bot from @BotFather with `TELEGRAM_BOT_TOKEN`. Its chats appear marked **bot**.
On localhost it uses long polling. In production set `TELEGRAM_MODE=webhook` and `PUBLIC_URL`.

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

## Login

- Email and password login. Passwords are hashed with scrypt.
- Sessions are signed, HttpOnly, SameSite=Lax cookies that last 30 days.
- `proxy.ts` sends anyone without a valid session to `/login`, or answers 401 for API calls.
  Each API route checks the session again too.
- The **first account** can only be created from `http://localhost` on the server itself.
  If the app is reachable from the internet before you've made it, set `SETUP_CODE` and enter that code on the setup screen.
  After one account exists, setup is turned off.
- Changing your password (Settings → Change password) signs out every other device.
- After 10 failed sign-ins (per IP or per account), sign-in is blocked for 15 minutes.
- Webhook URLs (`/api/webhooks/*`) stay public, because Telegram and Meta must reach them. They're protected by their own secrets.
- Forgot your password? Stop the app, delete the `users` entry from `data/db.json`, and restart to create the account again.

## How it works

```
Telegram ──(polling / webhook)──┐
                                ├─► lib/ingest.ts ─► lib/store.ts (data/db.json)
Messenger ───(webhook)──────────┘          │
                                           └─► lib/events.ts ─► /api/events (SSE) ─► browser
browser ─► POST /api/conversations/:id/messages ─► lib/send.ts ─► Telegram / Graph API
```

| Path | What it does |
| --- | --- |
| `lib/platforms/telegram-user.ts` | Your Telegram account (GramJS): QR / phone login, live messages, history, send |
| `lib/platforms/telegram.ts` | Telegram Bot API: parse updates, send, long polling or webhook setup |
| `lib/platforms/messenger.ts` | Messenger Platform: Facebook Login for Pages, webhook verification, signature check, send |
| `lib/config.ts`, `app/admin`, `app/api/admin/*` | Admin page: editable API settings, connection tests, users and roles |
| `lib/secure.ts` | Encrypts the stored Telegram session and Page tokens |
| `lib/ingest.ts` | Normalizes every incoming message, drops duplicates, updates unread counts |
| `lib/send.ts` | Sends a reply through the conversation's platform and tracks sending, sent or failed |
| `lib/store.ts` | JSON file store in `data/db.json` |
| `lib/demo.ts` | Sample chats (`DEMO_MODE`) |
| `app/api/events` | Server-Sent Events for live updates |
| `app/api/webhooks/*` | Webhook endpoints for Telegram and Messenger |
| `components/Inbox.tsx` | The inbox UI |
| `lib/auth.ts`, `lib/session.ts`, `proxy.ts` | Login, sessions, route protection |
| `app/login`, `app/api/auth/*` | Login / first-account setup page and auth API |

## Before going to production

- The JSON store and in-memory event bus are built for **one server process**.
  If you deploy to serverless or several instances, swap `lib/store.ts` for a database (Postgres, MongoDB…) and `lib/events.ts` for Redis pub/sub or similar.
- Serve the app over **HTTPS** so session cookies are marked `Secure` (`npm run build && npm start` sets that).
- Set `MESSENGER_APP_SECRET` and `TELEGRAM_WEBHOOK_SECRET` so forged webhook calls are rejected.
- Changing `AUTH_SECRET` makes the stored Telegram session and Page tokens unreadable. Reconnect both afterwards.
- The Telegram account connection stays open in the server process, so run the app on an always-on server (not serverless).
