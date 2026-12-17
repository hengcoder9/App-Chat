// Copies the cloud data of a Vercel deployment (MongoDB + private Vercel Blob) into the layout the app uses
// on one machine or cPanel hosting: <folder>/db.json plus <folder>/<file key> for stored files.
// Upload the folder's contents into the server's data folder (~/chating-data) while the app there is stopped.
//
//   node scripts/cloud-to-files.mjs <env file with MONGODB_URI and BLOB_READ_WRITE_TOKEN> <output folder>
//
// The server must use the same AUTH_SECRET: settings and Telegram logins are sealed with it.
// Then stop using the cloud copy: a Telegram login must never be used from two places at once.
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { MongoClient } from "mongodb";
import { get, list } from "@vercel/blob";

const [envFile, OUT] = process.argv.slice(2);
if (!envFile || !OUT) throw new Error("Usage: node scripts/cloud-to-files.mjs <env file> <output folder>");
const env = Object.fromEntries(
  fs.readFileSync(envFile, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => {
    const i = l.indexOf("=");
    return [l.slice(0, i), l.slice(i + 1).replace(/^"(.*)"$/, "$1")];
  }),
);
if (!env.MONGODB_URI) throw new Error(`No MONGODB_URI in ${envFile}`);
// Some home routers refuse the SRV lookup Atlas addresses need; ask a public resolver instead.
if (env.MONGODB_URI.startsWith("mongodb+srv:")) dns.setServers(["1.1.1.1", "8.8.8.8"]);
fs.mkdirSync(OUT, { recursive: true });
if (fs.existsSync(path.join(OUT, "db.json"))) throw new Error(`${OUT} already has a db.json: use an empty folder`);

const strip = ({ _id, ...rest }) => rest;
const client = await new MongoClient(env.MONGODB_URI).connect();
const out = { conversations: {}, messages: {}, meta: {}, users: {}, subscriptions: {}, payments: {} };
try {
  const db = client.db(env.MONGODB_DB || "chating");
  for (const u of await db.collection("users").find().toArray()) out.users[u.id ?? u._id] = { ...strip(u), id: u.id ?? u._id };
  for (const c of await db.collection("conversations").find().toArray()) out.conversations[c.id ?? c._id] = strip(c);
  for (const m of await db.collection("messages").find().sort({ at: 1 }).toArray()) (out.messages[m.conversationId] ??= []).push(strip(m));
  for (const m of await db.collection("meta").find().toArray()) out.meta[m._id] = m.value;
  // Member plans and payments (lib/billing.ts).
  for (const s of await db.collection("subscriptions").find().toArray()) out.subscriptions[s.userId ?? s._id] = { ...strip(s), userId: s.userId ?? s._id };
  for (const p of await db.collection("payments").find().toArray()) out.payments[p.id ?? p._id] = { ...strip(p), id: p.id ?? p._id };
  // Event numbers carry on, so open inboxes don't miss anything.
  const counter = await db.collection("counters").findOne({ _id: "events" });
  out.meta["events.seq"] = Number(counter?.seq ?? out.meta["events.seq"] ?? 0);
} finally {
  await client.close();
}
fs.writeFileSync(path.join(OUT, "db.json"), JSON.stringify(out));
const msgs = Object.values(out.messages).reduce((n, l) => n + l.length, 0);
console.log(`db.json: ${Object.keys(out.users).length} user(s), ${Object.keys(out.conversations).length} chats, ${msgs} messages, ${Object.keys(out.meta).length} settings`);

if (!env.BLOB_READ_WRITE_TOKEN) {
  console.log("No BLOB_READ_WRITE_TOKEN: stored files not copied.");
  process.exit(0);
}
const token = env.BLOB_READ_WRITE_TOKEN;
let cursor;
let n = 0;
let bytes = 0;
do {
  const page = await list({ cursor, limit: 1000, token });
  for (const b of page.blobs) {
    const r = await get(b.pathname, { access: "private", token });
    if (!r || r.statusCode !== 200) {
      console.log("skipped", b.pathname);
      continue;
    }
    const data = Buffer.from(await new Response(r.stream).arrayBuffer());
    const file = path.join(OUT, ...b.pathname.split("/"));
    if (!path.resolve(file).startsWith(path.resolve(OUT) + path.sep)) continue; // never write outside the folder
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    n++;
    bytes += data.length;
  }
  cursor = page.hasMore ? page.cursor : undefined;
} while (cursor);
console.log(`files: ${n} (${(bytes / 1e6).toFixed(1)} MB)`);
