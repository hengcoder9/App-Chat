import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { completeFacebookLogin } from "@/lib/platforms/messenger";
import { STATE_COOKIE, redirectUri } from "@/lib/fb-oauth";

// The Pages' recent chats are imported after the redirect is sent (after()), within this limit.
export const maxDuration = 120;

/** Facebook sends the browser back here after the person approves (or cancels). */
export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) return Response.redirect(new URL("/login", req.url));
  if (me.role !== "admin") return Response.redirect(new URL("/?settings=1&fb=Only admins can connect Facebook Pages", req.url));
  const url = new URL(req.url);
  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value ?? "";
  jar.delete({ name: STATE_COOKIE, path: "/api/messenger" });
  const back = (msg: string) => Response.redirect(new URL(`/?settings=1&fb=${encodeURIComponent(msg)}`, req.url));

  const state = url.searchParams.get("state") ?? "";
  if (!expected || state.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(expected))) {
    return back("Facebook login expired or was tampered with. Try again.");
  }
  if (url.searchParams.get("error")) return back(url.searchParams.get("error_description") || "Facebook login was cancelled.");
  const code = url.searchParams.get("code");
  if (!code) return back("Facebook didn't return a login code.");
  try {
    const pages = await completeFacebookLogin(code, redirectUri(req), me.id);
    return back(`ok:${pages.map((p) => p.name).join(", ")}`);
  } catch (e) {
    return back((e as Error).message);
  }
}
