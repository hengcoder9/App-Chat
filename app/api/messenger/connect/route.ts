import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { accessOf } from "@/lib/billing";
import { STATE_COOKIE, redirectUri } from "@/lib/fb-oauth";
import { facebookLoginUrl, oauthAvailable } from "@/lib/platforms/messenger";
import { trs } from "@/lib/i18n/server-lang";
import { settings } from "@/lib/i18n/settings";

/** Starts "Continue with Facebook": sends the browser to Facebook's login / Page picker. Anyone signed in may connect their own Pages. */
export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) return Response.redirect(new URL("/login", req.url));
  // A member whose plan has ended can't connect new Pages (the inbox shows the plans).
  if (!(await accessOf(me)).active) return Response.redirect(new URL("/?plans=1", req.url));
  if (!oauthAvailable()) return Response.redirect(new URL(`/?settings=1&fb=${encodeURIComponent(await trs(settings.srv_fbSetKeys))}`, req.url));
  const state = crypto.randomBytes(24).toString("base64url");
  (await cookies()).set({ name: STATE_COOKIE, value: state, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/messenger", maxAge: 600 });
  return Response.redirect(facebookLoginUrl(redirectUri(req), state));
}
