// One-time copy from data/db.json (one machine) to MongoDB (Vercel).
// Copies users (with their plans and payments), saved settings (API keys), the Telegram account login and known Telegram chats' ids.
// Chats and messages are not copied: they sync again from Telegram and Messenger.
//
//   node scripts/migrate-to-mongo.mjs <path to .env file with MONGODB_URI>
//
// The Vercel app must use the same AUTH_SECRET as this machine: settings and the login are sealed with it.
// Run it only while the local app is stopped. Afterwards remove the Telegram login from data/db.json
// (pass --forget-telegram) so only one place ever uses it.
import fs from "node:fs";
import dns from "node:dns";
import { MongoClient } from "mongodb";

const envFile = process.argv[2];
const forget = process.argv.includes("--forget-telegram");
if (!envFile) throw new Error("Usage: node scripts/migrate-to-mongo.mjs <env file> [--forget-telegram]");
const env = Object.fromEntries(
  fs.readFileSync(envFile, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => {
    const i = l.indexOf("=");
    return [l.slice(0, i), l.slice(i + 1).replace(/^"(.*)"$/, "$1")];
  }),
);
if (!env.MONGODB_URI) throw new Error(`No MONGODB_URI in ${envFile}`);

const DB_FILE = "data/db.json";
const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
const KEEP_META = (k) => k === "settings" || k.startsWith("settings:") || k === "demo.seeded" || k === "telegramUser.session" || k === "telegramUser.me" || k === "telegramUser.owner" || k === "messenger.pages" || k.startsWith("tgu.peer:");

// Some home routers refuse the SRV lookup Atlas addresses need; ask a public resolver instead.
if (env.MONGODB_URI.startsWith("mongodb+srv:")) dns.setServers(["1.1.1.1", "8.8.8.8"]);
const client = await new MongoClient(env.MONGODB_URI).connect();
try {
  const m = client.db(env.MONGODB_DB || "chating");
  let users = 0;
  for (const u of Object.values(db.users ?? {})) {
    await m.collection("users").replaceOne({ _id: u.id }, { ...u, _id: u.id }, { upsert: true });
    users++;
  }
  // Member plans and payments (lib/billing.ts).
  for (const s of Object.values(db.subscriptions ?? {})) await m.collection("subscriptions").replaceOne({ _id: s.userId }, { ...s, _id: s.userId }, { upsert: true });
  for (const p of Object.values(db.payments ?? {})) await m.collection("payments").replaceOne({ _id: p.id }, { ...p, _id: p.id }, { upsert: true });
  let meta = 0;
  for (const [k, value] of Object.entries(db.meta ?? {})) {
    if (!KEEP_META(k)) continue;
    await m.collection("meta").updateOne({ _id: k }, { $set: { value } }, { upsert: true });
    meta++;
  }
  console.log(`Copied ${users} user(s) and ${meta} setting(s)/id(s) to MongoDB.`);
} finally {
  await client.close();
}

if (forget) {
  for (const k of ["telegramUser.session", "telegramUser.me", "telegramUser.owner"]) delete db.meta[k];
  fs.writeFileSync(DB_FILE, JSON.stringify(db));
  console.log("Removed the Telegram login from data/db.json (this machine no longer uses it).");
}
