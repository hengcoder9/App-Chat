import crypto from "node:crypto";
import { cookies } from "next/headers";
import { SESSION_COOKIE, createSessionToken, sessionCookie, verifySessionToken } from "./session";
import { countUsers, findUserByEmail, getUser, listUsers, putUser } from "./store";
import type { SessionUser, User } from "./types";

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

/* ---------- login rate limit (in memory, per IP) ---------- */

const g = globalThis as unknown as { __loginAttempts?: Map<string, { n: number; until: number }> };
const attempts = (g.__loginAttempts ??= new Map());
const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 10;

export function loginBlocked(key: string): number {
  const a = attempts.get(key);
  if (!a || a.until < Date.now()) return 0;
  return a.n >= MAX_ATTEMPTS ? Math.ceil((a.until - Date.now()) / 60_000) : 0;
}

export function recordFailure(key: string) {
  const a = attempts.get(key);
  if (!a || a.until < Date.now()) attempts.set(key, { n: 1, until: Date.now() + WINDOW_MS });
  else a.n++;
}

/* ---------- users ---------- */

/** Accounts made before roles existed: the oldest one is the admin. */
export function roleOf(u: User): "admin" | "member" {
  return u.role ?? (listUsers()[0]?.id === u.id ? "admin" : "member");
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

export function authenticate(email: string, password: string, rateKeys: string[]): User | null {
  const user = findUserByEmail(email);
  const ok = checkPassword(password, user?.passwordHash ?? DUMMY_HASH) && Boolean(user);
  if (!ok) {
    rateKeys.forEach(recordFailure);
    return null;
  }
  rateKeys.forEach((k) => attempts.delete(k));
  return user!;
}

export function createUser(input: { email: string; name: string; password: string; role?: "admin" | "member" }): User {
  return putUser({
    id: crypto.randomUUID(),
    email: input.email.trim().toLowerCase(),
    name: input.name.trim() || input.email.split("@")[0],
    passwordHash: hashPassword(input.password),
    sessionVersion: 1,
    createdAt: Date.now(),
    role: input.role ?? (countUsers() === 0 ? "admin" : "member"),
  });
}

export const needsSetup = () => countUsers() === 0;

/**
 * First-account setup is only allowed while no user exists, and only from this machine
 * (not through a tunnel/proxy) unless SETUP_CODE is set and given.
 */
export function setupAllowed(req: Request, code?: string): boolean {
  if (!needsSetup()) return false;
  const setupCode = process.env.SETUP_CODE;
  if (setupCode) return code === setupCode;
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
  const p = verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!p) return null;
  const user = getUser(p.uid);
  if (!user || user.sessionVersion !== p.v) return null;
  return toSessionUser(user);
}

/** For API routes: returns the user, or a 401 response to send back. */
export async function requireUser(): Promise<SessionUser | Response> {
  return (await getCurrentUser()) ?? Response.json({ error: "Not signed in" }, { status: 401 });
}

/** For admin-only API routes: the admin, or a 401/403 response to send back. */
export async function requireAdmin(): Promise<SessionUser | Response> {
  const u = await getCurrentUser();
  if (!u) return Response.json({ error: "Not signed in" }, { status: 401 });
  if (u.role !== "admin") return Response.json({ error: "Only admins can do this." }, { status: 403 });
  return u;
}

export function changePassword(userId: string, current: string, next: string): string | null {
  const user = getUser(userId);
  if (!user || !checkPassword(current, user.passwordHash)) return "Current password is wrong.";
  const bad = validatePassword(next);
  if (bad) return bad;
  user.passwordHash = hashPassword(next);
  user.sessionVersion++; // signs out every other device
  putUser(user);
  return null;
}

export const clientIp = (req: Request) =>
  req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
