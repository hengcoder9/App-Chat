import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "./lib/session";

/**
 * First line of defence: no valid session cookie → redirect pages to /login, 401 for APIs.
 * Route handlers check the session again (getCurrentUser / requireUser), including
 * whether it was revoked by a password change.
 */
export function proxy(req: NextRequest) {
  let signedIn: boolean;
  try {
    signedIn = Boolean(verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value));
  } catch (e) {
    // AUTH_SECRET missing: pages go to /login, which says what to set; APIs get the reason.
    if (req.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    return NextResponse.redirect(new URL("/login", req.url));
  }
  if (signedIn) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  // Everything except: login page, auth + webhook APIs, the payment callback (public, hash-checked), Next internals and static files.
  // /api/updates and /api/status are polled by every open inbox; they check the session themselves
  // (requireUser), so skipping the proxy there halves those serverless calls.
  // /api/uploads (Blob upload tokens) stays behind the cookie: only the signed-in browser calls it.
  // manifest.webmanifest: browsers fetch it without cookies, so a redirect would break "Add to Home Screen".
  matcher: ["/((?!login|api/auth/|api/webhooks/|api/billing/callback|api/updates|api/status|_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)"],
};
