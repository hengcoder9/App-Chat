import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { accessOf } from "@/lib/billing";
import { forgetOwners } from "@/lib/ownership";
import { completeFacebookLogin } from "@/lib/platforms/messenger";
import { listUsers } from "@/lib/store";
import { STATE_COOKIE, redirectUri } from "@/lib/fb-oauth";
import { tr } from "@/lib/i18n";
import { getLang } from "@/lib/i18n/server-lang";
import { settings } from "@/lib/i18n/settings";
import { trPlatform } from "@/lib/i18n/platform";

// The Pages' recent chats are imported after the redirect is sent (after()), within this limit.
export const maxDuration = 120;

/** Facebook sends the browser back here after the person approves (or cancels). */
export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) return Response.redirect(new URL("/login", req.url));
  const url = new URL(req.url);
  const lang = await getLang();
  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value ?? "";
  jar.delete({ name: STATE_COOKIE, path: "/api/messenger" });
  const back = (msg: string) => Response.redirect(new URL(`/?settings=1&fb=${encodeURIComponent(msg)}`, req.url));

  if (!(await accessOf(me)).active) return Response.redirect(new URL("/?plans=1", req.url));

  const state = url.searchParams.get("state") ?? "";
  if (!expected || state.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(expected))) {
    return back(tr(lang, settings.srv_fbExpired));
  }
  if (url.searchParams.get("error")) return back(url.searchParams.get("error_description") || tr(lang, settings.srv_fbCancelled));
  const code = url.searchParams.get("code");
  if (!code) return back(tr(lang, settings.srv_fbNoCode));
  try {
    const { added, kept } = await completeFacebookLogin(code, redirectUri(req), { id: me.id, admin: me.role === "admin" });
    forgetOwners();
    // Pages someone else connected stay theirs: say so, by name.
    const users = kept.length ? await listUsers() : [];
    const nameOf = (id?: string) => users.find((u) => u.id === id)?.name ?? tr(lang, settings.srv_someoneElse);
    const keptNote = kept.map((p) => tr(lang, settings.srv_pageKept, { page: p.name, name: nameOf(p.connectedBy) })).join(" ");
    if (!added.length) return back(keptNote);
    const done = tr(lang, settings.srv_pagesConnected, { pages: added.map((p) => p.name).join(", ") });
    return back(`ok:${keptNote ? `${done} ${keptNote}` : done}`);
  } catch (e) {
    return back(trPlatform(lang, (e as Error).message));
  }
}
