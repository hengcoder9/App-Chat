import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { forgetOwners } from "@/lib/ownership";
import { completeFacebookLogin } from "@/lib/platforms/messenger";
import { listUsers } from "@/lib/store";
import { STATE_COOKIE, redirectUri } from "@/lib/fb-oauth";

// The Pages' recent chats are imported after the redirect is sent (after()), within this limit.
export const maxDuration = 120;

/** Facebook sends the browser back here after the person approves (or cancels). */
export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) return Response.redirect(new URL("/login", req.url));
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
    const { added, kept } = await completeFacebookLogin(code, redirectUri(req), { id: me.id, admin: me.role === "admin" });
    forgetOwners();
    // Pages someone else connected stay theirs: say so, by name.
    const users = kept.length ? await listUsers() : [];
    const nameOf = (id?: string) => users.find((u) => u.id === id)?.name ?? "someone else";
    const keptNote = kept.map((p) => `${p.name} is already connected by ${nameOf(p.connectedBy)} and stays with them.`).join(" ");
    if (!added.length) return back(keptNote);
    const done = `Connected: ${added.map((p) => p.name).join(", ")}. Recent conversations are being imported.`;
    return back(`ok:${keptNote ? `${done} ${keptNote}` : done}`);
  } catch (e) {
    return back((e as Error).message);
  }
}
