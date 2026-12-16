import crypto from "node:crypto";

/*
 * Stateless signed session token: base64url(JSON payload) + "." + HMAC-SHA256.
 * No store access here, so the proxy can check it cheaply on every request.
 */

export const SESSION_COOKIE = "chating_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days, in seconds

export interface SessionPayload {
  uid: string;
  /** User's sessionVersion when the token was issued. */
  v: number;
  /** Expiry, unix seconds. */
  exp: number;
}

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) {
    throw new Error(
      process.env.VERCEL
        ? "AUTH_SECRET is missing or shorter than 32 characters. Set it in the Vercel project's environment variables, then redeploy."
        : "AUTH_SECRET is missing or shorter than 32 characters. Set it in .env.local.",
    );
  }
  return s;
}

const sign = (data: string) => crypto.createHmac("sha256", secret()).update(data).digest("base64url");

export function createSessionToken(uid: string, v: number): string {
  const payload: SessionPayload = { uid, v, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE };
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${data}.${sign(data)}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token) return null;
  const [data, sig] = token.split(".");
  if (!data || !sig) return null;
  const expected = Buffer.from(sign(data));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(data, "base64url").toString()) as SessionPayload;
    if (typeof p.uid !== "string" || typeof p.exp !== "number" || p.exp < Date.now() / 1000) return null;
    return p;
  } catch {
    return null;
  }
}

export function sessionCookie(token: string) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  };
}
