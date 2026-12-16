import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { STATE_COOKIE, redirectUri } from "@/lib/fb-oauth";
import { facebookLoginUrl, oauthAvailable } from "@/lib/platforms/messenger";

/** Starts "Continue with Facebook": sends the browser to Facebook's login / Page picker. */
export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) return Response.redirect(new URL("/login", req.url));
  if (me.role !== "admin") return Response.redirect(new URL("/?settings=1&fb=Only admins can connect Facebook Pages", req.url));
  if (!oauthAvailable()) return Response.redirect(new URL("/?settings=1&fb=Set MESSENGER_APP_ID and MESSENGER_APP_SECRET first", req.url));
  const state = crypto.randomBytes(24).toString("base64url");
  (await cookies()).set({ name: STATE_COOKIE, value: state, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/messenger", maxAge: 600 });
  return Response.redirect(facebookLoginUrl(redirectUri(req), state));
}
