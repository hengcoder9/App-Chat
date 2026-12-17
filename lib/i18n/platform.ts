import { tr, type Entry, type Lang } from "./index";

/**
 * Messages made by the platform code (lib/platforms/*, lib/deploy-env.ts) that reach users: sign-in and
 * send errors, account and Page status notes.
 *
 * The lib code keeps producing (and storing) the English text, taken from the `en` of these entries, so
 * a stored or shared message (the Telegram login doc, a Page's tokenError, a failed message) stays the
 * same for everyone. Routes translate it for the reader with trPlatform(lang, text) when they answer.
 */
export const platform = {
  // ---- Telegram account sign-in (lib/platforms/telegram-user.ts) ----
  tgPhoneInvalid: {
    en: "That phone number isn't valid. Use international format, e.g. +855 12 345 678.",
    km: "លេខទូរស័ព្ទនេះមិនត្រឹមត្រូវទេ។ សូមប្រើទម្រង់អន្តរជាតិ ឧ. +855 12 345 678។",
  },
  tgPhoneBanned: { en: "This phone number is banned by Telegram.", km: "លេខទូរស័ព្ទនេះត្រូវបាន Telegram ហាមឃាត់។" },
  tgPhoneUnoccupied: {
    en: "This phone number has no Telegram account. Create one in the Telegram app first.",
    km: "លេខទូរស័ព្ទនេះមិនមានគណនី Telegram ទេ។ សូមបង្កើតគណនីក្នុងកម្មវិធី Telegram ជាមុនសិន។",
  },
  tgCodeInvalid: {
    en: "Wrong code. Check the code Telegram sent you and try again.",
    km: "លេខកូដមិនត្រឹមត្រូវ។ សូមពិនិត្យលេខកូដដែល Telegram បានផ្ញើមកអ្នក រួចសាកម្តងទៀត។",
  },
  tgCodeEmpty: { en: "Enter the code Telegram sent you.", km: "សូមបញ្ចូលលេខកូដដែល Telegram បានផ្ញើមកអ្នក។" },
  tgCodeExpired: { en: "The code expired. Start again to get a new one.", km: "លេខកូដបានផុតកំណត់។ សូមចាប់ផ្តើមម្តងទៀត ដើម្បីទទួលលេខកូដថ្មី។" },
  tgPasswordInvalid: { en: "Wrong two-step verification password.", km: "ពាក្យសម្ងាត់ផ្ទៀងផ្ទាត់ពីរជំហានមិនត្រឹមត្រូវ។" },
  tgQrExpired: { en: "The QR code expired. Start again.", km: "កូដ QR បានផុតកំណត់។ សូមចាប់ផ្តើមម្តងទៀត។" },
  tgApiIdInvalid: { en: "TELEGRAM_API_ID / TELEGRAM_API_HASH are not valid.", km: "TELEGRAM_API_ID / TELEGRAM_API_HASH មិនត្រឹមត្រូវទេ។" },
  tgCancelled: { en: "Sign-in cancelled.", km: "បានបោះបង់ការចូល។" },
  tgWaitMin: { en: "Telegram asks to wait {n} min before trying again.", km: "Telegram ស្នើឱ្យរង់ចាំ {n} នាទី មុននឹងសាកម្តងទៀត។" },
  tgWaitSec: { en: "Telegram asks to wait {n} s before trying again.", km: "Telegram ស្នើឱ្យរង់ចាំ {n} វិនាទី មុននឹងសាកម្តងទៀត។" },
  tgBusy: { en: "Telegram is busy with another request. Try again in a moment.", km: "Telegram កំពុងរវល់ជាមួយសំណើផ្សេង។ សូមសាកម្តងទៀតបន្តិចទៀត។" },
  tgBusySignOut: {
    en: "Telegram is busy with another request, so you weren't signed out. Try again in a moment.",
    km: "Telegram កំពុងរវល់ជាមួយសំណើផ្សេង ដូច្នេះអ្នកមិនទាន់បានចាកចេញទេ។ សូមសាកម្តងទៀតបន្តិចទៀត។",
  },
  tgCantReach: { en: "Couldn't reach Telegram. Try again in a moment.", km: "មិនអាចភ្ជាប់ទៅ Telegram បានទេ។ សូមសាកម្តងទៀតបន្តិចទៀត។" },
  tgCantReachSignOut: {
    en: "Couldn't reach Telegram to sign out, so nothing was changed. Try again in a moment.",
    km: "មិនអាចភ្ជាប់ទៅ Telegram ដើម្បីចាកចេញបានទេ ដូច្នេះគ្មានអ្វីត្រូវបានផ្លាស់ប្តូរទេ។ សូមសាកម្តងទៀតបន្តិចទៀត។",
  },
  tgSignInBusy: { en: "Telegram sign-in is busy. Try again in a moment.", km: "ការចូល Telegram កំពុងរវល់។ សូមសាកម្តងទៀតបន្តិចទៀត។" },
  tgSignInExpired: { en: "This sign-in expired. Start again.", km: "ការចូលនេះបានផុតកំណត់។ សូមចាប់ផ្តើមម្តងទៀត។" },
  tgTaken: {
    en: "This Telegram account is already connected here by someone else. Ask them or an admin to sign it out first.",
    km: "គណនី Telegram នេះត្រូវបានភ្ជាប់នៅទីនេះដោយអ្នកផ្សេងរួចហើយ។ សូមស្នើគាត់ ឬអ្នកគ្រប់គ្រង ឱ្យចាកចេញពីគណនីនេះជាមុនសិន។",
  },
  tgApiNotSet: {
    en: "Set TELEGRAM_API_ID and TELEGRAM_API_HASH in Admin → Connections first.",
    km: "សូមកំណត់ TELEGRAM_API_ID និង TELEGRAM_API_HASH នៅក្នុង អ្នកគ្រប់គ្រង → ការតភ្ជាប់ ជាមុនសិន។",
  },
  tgUnexpected: { en: "Telegram answered unexpectedly. Try again.", km: "Telegram បានឆ្លើយតបខុសពីការរំពឹងទុក។ សូមសាកម្តងទៀត។" },
  tgNotWaiting: { en: "Telegram isn't waiting for that right now.", km: "ឥឡូវនេះ Telegram មិនកំពុងរង់ចាំព័ត៌មាននេះទេ។" },
  tgTimedOut: { en: "{what} timed out", km: "Telegram មិនបានឆ្លើយតបទាន់ពេលទេ។ សូមសាកម្តងទៀត។" },

  // ---- Telegram account: connection and sending ----
  tgNotConnected: {
    en: "Your Telegram account isn't connected. Sign in again in Settings.",
    km: "គណនី Telegram របស់អ្នកមិនបានភ្ជាប់ទេ។ សូមចូលម្តងទៀតនៅក្នុងការកំណត់។",
  },
  tgClosed: { en: "The Telegram connection was closed.", km: "ការតភ្ជាប់ Telegram ត្រូវបានបិទ។" },
  tgLost: { en: "Lost hold of the Telegram connection. Try again.", km: "បាត់ការតភ្ជាប់ Telegram។ សូមសាកម្តងទៀត។" },
  tgLiveDropped: { en: "The live Telegram connection dropped.", km: "ការតភ្ជាប់ផ្ទាល់ទៅ Telegram បានដាច់។" },
  tgRestarting: { en: "The server is restarting. Try again in a moment.", km: "ម៉ាស៊ីនមេកំពុងចាប់ផ្តើមឡើងវិញ។ សូមសាកម្តងទៀតបន្តិចទៀត។" },
  tgNoDc: { en: "Telegram has no data center {dc}.", km: "Telegram មិនមាន data center {dc} ទេ។" },
  tgCantReachDc: { en: "Couldn't reach Telegram data center {dc}.", km: "មិនអាចភ្ជាប់ទៅ data center {dc} របស់ Telegram បានទេ។" },
  tgCantMessage: {
    en: "Telegram doesn't let this account message that person yet. Open the chat once in the Telegram app, then try again.",
    km: "Telegram មិនទាន់អនុញ្ញាតឱ្យគណនីនេះផ្ញើសារទៅអ្នកនោះនៅឡើយទេ។ សូមបើកការសន្ទនានេះម្តងក្នុងកម្មវិធី Telegram រួចសាកម្តងទៀត។",
  },
  tgStickerGone: {
    en: "This sticker can't be sent anymore. Open the stickers again and pick another one.",
    km: "ស្ទីគ័រនេះមិនអាចផ្ញើបានទៀតទេ។ សូមបើកស្ទីគ័រម្តងទៀត ហើយជ្រើសរើសមួយផ្សេង។",
  },
  tgStickerNoId: {
    en: "Telegram didn't say which message the sticker became.",
    km: "Telegram មិនបានប្រាប់ថាស្ទីគ័រនេះបានក្លាយជាសារមួយណាទេ។",
  },
  tgSessionDuplicated: {
    en: "Telegram ended this app's session because it was used from two places at once. Sign in again.",
    km: "Telegram បានបញ្ចប់ការចូលរបស់កម្មវិធីនេះ ព្រោះវាត្រូវបានប្រើពីកន្លែងពីរក្នុងពេលតែមួយ។ សូមចូលម្តងទៀត។",
  },
  tgSessionEnded: {
    en: "The Telegram session was ended (signed out from another device). Sign in again.",
    km: "ការចូល Telegram ត្រូវបានបញ្ចប់ (បានចាកចេញពីឧបករណ៍ផ្សេង)។ សូមចូលម្តងទៀត។",
  },

  // ---- Telegram bot (lib/platforms/telegram.ts) ----
  botNotConnected: {
    en: "Telegram is not connected. Add TELEGRAM_BOT_TOKEN to .env.local",
    km: "Telegram មិនទាន់បានភ្ជាប់ទេ។ សូមបន្ថែម TELEGRAM_BOT_TOKEN ទៅក្នុង .env.local",
  },
  botFileTooBig: { en: "Telegram bots can send files up to 50 MB.", km: "បូត Telegram អាចផ្ញើឯកសារបានធំបំផុត 50 MB។" },
  botWebhookNeedsUrl: { en: "Receiving by webhook needs the Public URL setting.", km: "ការទទួលតាម webhook ត្រូវការការកំណត់ Public URL។" },
  botMessagesGoTo: {
    en: "This bot's messages go to {url}. Use a separate bot token on this computer, or save the bot settings on /admin to receive them here.",
    km: "សាររបស់បូតនេះត្រូវបានផ្ញើទៅ {url}។ សូមប្រើ bot token ដាច់ដោយឡែកនៅលើកុំព្យូទ័រនេះ ឬរក្សាទុកការកំណត់បូតនៅ /admin ដើម្បីទទួលវានៅទីនេះ។",
  },
  botSendsTo: {
    en: "Telegram sends this bot's messages to {url}. Save the bot settings on /admin to use this app.",
    km: "Telegram ផ្ញើសាររបស់បូតនេះទៅ {url}។ សូមរក្សាទុកការកំណត់បូតនៅ /admin ដើម្បីប្រើកម្មវិធីនេះ។",
  },

  // ---- Facebook Messenger (lib/platforms/messenger.ts) ----
  fbReconnect: {
    en: "Facebook no longer accepts this Page's access (password changed, or the app was removed from the Page). Connect it again with “Continue with Facebook”.",
    km: "Facebook លែងទទួលយកសិទ្ធិចូលរបស់ផេកនេះហើយ (ពាក្យសម្ងាត់ត្រូវបានប្តូរ ឬកម្មវិធីត្រូវបានដកចេញពីផេក)។ សូមភ្ជាប់វាម្តងទៀត ដោយចុច «បន្តជាមួយ Facebook»។",
  },
  fbTokenUnreadable: {
    en: "This Page's saved access can't be read (the app's AUTH_SECRET changed). Connect it again.",
    km: "មិនអាចអានសិទ្ធិចូលដែលបានរក្សាទុករបស់ផេកនេះបានទេ (AUTH_SECRET របស់កម្មវិធីត្រូវបានប្តូរ)។ សូមភ្ជាប់វាម្តងទៀត។",
  },
  fbNoPages: {
    en: "No Facebook Pages were shared. Pick at least one Page in the Facebook dialog.",
    km: "មិនមានផេក Facebook ណាមួយត្រូវបានចែករំលែកទេ។ សូមជ្រើសរើសផេកយ៉ាងហោចណាស់មួយ ក្នុងផ្ទាំង Facebook។",
  },
  fbNotConnected: {
    en: "Messenger is not connected. Use “Continue with Facebook” in Settings.",
    km: "Messenger មិនទាន់បានភ្ជាប់ទេ។ សូមចុច «បន្តជាមួយ Facebook» នៅក្នុងការកំណត់។",
  },
  fbMessageRejected: { en: "Facebook didn't accept the message.", km: "Facebook មិនបានទទួលយកសារនេះទេ។" },
  fbFileTooBig: { en: "Messenger can send files up to 25 MB.", km: "Messenger អាចផ្ញើឯកសារបានធំបំផុត 25 MB។" },
  fbFileRejected: { en: "Facebook didn't accept the file.", km: "Facebook មិនបានទទួលយកឯកសារនេះទេ។" },
  fbNeedAppSecret: {
    en: "Add the App secret (Admin → Connections) to receive messages: without it the webhook can't be checked.",
    km: "សូមបញ្ចូល App secret (អ្នកគ្រប់គ្រង → ការតភ្ជាប់) ដើម្បីទទួលសារ៖ បើគ្មានវា webhook មិនអាចត្រូវបានពិនិត្យទេ។",
  },
  fbConnectAgain: { en: "{names}: connect again with “Continue with Facebook”.", km: "{names}៖ សូមភ្ជាប់ម្តងទៀត ដោយចុច «បន្តជាមួយ Facebook»។" },

  // ---- Hosting setup (lib/deploy-env.ts) ----
  deployWhere: {
    en: "Add it in Vercel → Project → Settings → Environment Variables (for Production and Preview), then redeploy.",
    km: "សូមបន្ថែមវានៅក្នុង Vercel → Project → Settings → Environment Variables (សម្រាប់ Production និង Preview) រួចដាក់ឱ្យដំណើរការឡើងវិញ (redeploy)។",
  },
  deployNeedsDb: {
    en: "On Vercel this app needs the MongoDB database (MONGODB_URI), and it isn't set.",
    km: "នៅលើ Vercel កម្មវិធីនេះត្រូវការមូលដ្ឋានទិន្នន័យ MongoDB (MONGODB_URI) ប៉ុន្តែវាមិនទាន់បានកំណត់ទេ។",
  },
  deployNeedsBlob: {
    en: "On Vercel this app needs a private Vercel Blob store with a read-write token (BLOB_READ_WRITE_TOKEN), and it isn't set.",
    km: "នៅលើ Vercel កម្មវិធីនេះត្រូវការ Vercel Blob store ឯកជន ដែលមាន token អាន-សរសេរ (BLOB_READ_WRITE_TOKEN) ប៉ុន្តែវាមិនទាន់បានកំណត់ទេ។",
  },
  deployNotSetUp: { en: "This deployment isn't set up yet. Missing: {list}.", km: "ការដាក់ឱ្យដំណើរការនេះមិនទាន់បានរៀបចំនៅឡើយទេ។ ខ្វះ៖ {list}។" },
  deployAuthSecret: { en: "AUTH_SECRET (at least 32 random characters)", km: "AUTH_SECRET (យ៉ាងតិច 32 តួអក្សរចៃដន្យ)" },
} as const satisfies Record<string, Entry>;

const P = platform;
const EXACT = new Map<string, Entry>(Object.values(P).filter((e) => !e.en.includes("{")).map((e) => [e.en, e]));

/** Messages with a value inside: the English pattern, its entry and how to read the value back. */
const PATTERNS: [RegExp, Entry, string][] = [
  [/^Telegram asks to wait (\d+) min before trying again\.$/, P.tgWaitMin, "n"],
  [/^Telegram asks to wait (\d+) s before trying again\.$/, P.tgWaitSec, "n"],
  [/^(.+) timed out$/, P.tgTimedOut, "what"],
  [/^Telegram has no data center (.+)\.$/, P.tgNoDc, "dc"],
  [/^Couldn't reach Telegram data center (.+)\.$/, P.tgCantReachDc, "dc"],
  [/^This bot's messages go to (\S+)\. Use a separate bot token/, P.botMessagesGoTo, "url"],
  [/^Telegram sends this bot's messages to (\S+)\. Save the bot settings/, P.botSendsTo, "url"],
  [/^([\s\S]+): connect again with “Continue with Facebook”\.$/, P.fbConnectAgain, "names"],
];

/**
 * A message from the platform code in the reader's language. Known English messages (see `platform`)
 * are translated, also when they end a longer "Prefix: message" text; anything else (Telegram's and
 * Facebook's own error text, names) passes through unchanged.
 */
export function trPlatform(lang: Lang, text: string): string;
export function trPlatform(lang: Lang, text: string | undefined): string | undefined;
export function trPlatform(lang: Lang, text: string | undefined): string | undefined {
  if (!text || lang === "en") return text;
  const whole = one(lang, text);
  if (whole != null) return whole;
  // Deploy errors: "<what it needs> <where to add it>".
  for (const need of [P.deployNeedsDb, P.deployNeedsBlob]) {
    if (text === `${need.en} ${P.deployWhere.en}`) return `${tr(lang, need)} ${tr(lang, P.deployWhere)}`;
  }
  const missing = /^This deployment isn't set up yet\. Missing: (.+)\. Add it in Vercel/.exec(text);
  if (missing) return deployEnvText(lang, missing[1].split(", ").map((m) => (m === P.deployAuthSecret.en ? "AUTH_SECRET" : m)));
  return text;
}

function one(lang: Lang, text: string): string | undefined {
  const e = EXACT.get(text);
  if (e) return tr(lang, e);
  for (const [re, entry, name] of PATTERNS) {
    const m = re.exec(text);
    if (m) return tr(lang, entry, { [name]: m[1] });
  }
  return undefined;
}

/** "This deployment isn't set up yet. Missing: …. Add it in Vercel → …" in a language. */
export function deployEnvText(lang: Lang, missing: string[]): string {
  const list = missing.map((m) => (m === "AUTH_SECRET" ? tr(lang, P.deployAuthSecret) : m)).join(", ");
  return `${tr(lang, P.deployNotSetUp, { list })} ${tr(lang, P.deployWhere)}`;
}
