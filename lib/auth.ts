import crypto from "node:crypto";
import { cookies } from "next/headers";
import { SESSION_COOKIE, createSessionToken, sessionCookie, verifySessionToken } from "./session";
import { loadSettings } from "./config";
import { countUsers, findUserByEmail, getUser, kvDel, kvIncr, listUsers, putUser } from "./store";
import type { SessionUser, User } from "./types";
import { server } from "./i18n/server";
import { trs } from "./i18n/server-lang";

/* ---------- passwords (scrypt, built into Node) ---------- */

const KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function checkPassword(password: string, stored: string): boolean {
  const [algo, saltHex, hashHex] = stored.split("$");
  if (algo !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

export function validatePassword(p: unknown): string | null {
  if (typeof p !== "string" || p.length < 8) return "Password must be at least 8 characters.";
  if (p.length > 200) return "Password is too long.";
  return null;
}

// Hash used to spend the same time when the email doesn't exist (avoids leaking which emails exist).
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString("hex"));

/* ---------- login rate limit (per IP / per email, shared by every instance) ---------- */

const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 10;
const attemptKey = (key: string) => `loginfail:${key}`;

/**
 * Counts a password attempt for each key, atomically, before the password is checked (so a burst of
 * parallel requests can't all slip under the limit). Returns true when any key is over the limit.
 * Call clearAttempts after a correct password.
 */
export async function countAttempt(keys: string[]): Promise<boolean> {
  const counts = await Promise.all(keys.map((k) => kvIncr(attemptKey(k), WINDOW_MS)));
  return counts.some((n) => n > MAX_ATTEMPTS);
}

export async function clearAttempts(keys: string[]): Promise<void> {
  await Promise.all(keys.map((k) => kvDel(attemptKey(k))));
}

export const TOO_MANY_ATTEMPTS = "Too many attempts. Try again in 15 minutes.";

/* ---------- users ---------- */

/** Every account has a role once migrateRoles has run (see getCurrentUser). */
export function roleOf(u: User): "admin" | "member" {
  return u.role ?? "member";
}

/**
 * Accounts made before roles existed have none: the oldest one is the admin, the rest members.
 * Saves the role on each such account, once, so roleOf never needs the store.
 */
export async function migrateRoles() {
  const users = await listUsers();
  for (const [i, u] of users.entries()) {
    if (u.role) continue;
    u.role = i === 0 ? "admin" : "member";
    await putUser(u);
  }
}

export const avatarUrlOf = (u: User) => (u.avatar ? `/api/profile/avatar/${u.id}?v=${u.avatar.at}` : undefined);

export const toSessionUser = (u: User): SessionUser => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: roleOf(u),
  bio: u.bio || undefined,
  avatarUrl: avatarUrlOf(u),
});

/** The user when the email and password match, else null. Rate limiting: see countAttempt. */
export async function authenticate(email: string, password: string): Promise<User | null> {
  const user = await findUserByEmail(email);
  const ok = checkPassword(password, user?.passwordHash ?? DUMMY_HASH) && Boolean(user);
  return ok ? user! : null;
}

export async function createUser(input: { email: string; name: string; password: string; role?: "admin" | "member" }): Promise<User> {
  return putUser({
    id: crypto.randomUUID(),
    email: input.email.trim().toLowerCase(),
    name: input.name.trim() || input.email.split("@")[0],
    passwordHash: hashPassword(input.password),
    sessionVersion: 1,
    createdAt: Date.now(),
    role: input.role ?? ((await countUsers()) === 0 ? "admin" : "member"),
  });
}

export const needsSetup = async () => (await countUsers()) === 0;

/** Compares two strings in constant time (hashes first, so lengths don't leak either). */
export function safeEqual(a: string, b: string): boolean {
  const h = (x: string) => crypto.createHash("sha256").update(x).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

/**
 * First-account setup is only allowed while no user exists, and only from this machine
 * (not through a tunnel/proxy) unless SETUP_CODE is set and given.
 */
export async function setupAllowed(req: Request, code?: string): Promise<boolean> {
  if (!(await needsSetup())) return false;
  const setupCode = process.env.SETUP_CODE;
  if (setupCode) return typeof code === "string" && safeEqual(code, setupCode);
  const host = (req.headers.get("host") ?? "").split(":")[0];
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(host);
  const proxied = req.headers.has("x-forwarded-host") && req.headers.get("x-forwarded-host")?.split(":")[0] !== host;
  return local && !proxied;
}

/* ---------- sessions ---------- */

export async function startSession(user: User) {
  (await cookies()).set(sessionCookie(createSessionToken(user.id, user.sessionVersion)));
}

export async function endSession() {
  (await cookies()).delete(SESSION_COOKIE);
}

/** The signed-in user, or null. Also rejects tokens from before a password change. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  // Everything that checks the session may read settings next (cfg), so have them fresh.
  await loadSettings();
  const p = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!p) return null;
  let user = await getUser(p.uid);
  if (user && !user.role) {
    await migrateRoles();
    user = await getUser(p.uid);
  }
  if (!user || user.sessionVersion !== p.v) return null;
  return toSessionUser(user);
}

/** For API routes: returns the user, or a 401 response to send back. */
export async function requireUser(): Promise<SessionUser | Response> {
  return (await getCurrentUser()) ?? Response.json({ error: await trs(server.notSignedIn) }, { status: 401 });
}

/** For admin-only API routes: the admin, or a 401/403 response to send back. */
export async function requireAdmin(): Promise<SessionUser | Response> {
  const u = await getCurrentUser();
  if (!u) return Response.json({ error: await trs(server.notSignedIn) }, { status: 401 });
  if (u.role !== "admin") return Response.json({ error: await trs(server.onlyAdmins) }, { status: 403 });
  return u;
}

export async function changePassword(userId: string, current: string, next: string): Promise<string | null> {
  const user = await getUser(userId);
  if (!user || !checkPassword(current, user.passwordHash)) return "Current password is wrong.";
  const bad = validatePassword(next);
  if (bad) return bad;
  user.passwordHash = hashPassword(next);
  user.sessionVersion++; // signs out every other device
  await putUser(user);
  return null;
}

export const clientIp = (req: Request) =>
  req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
