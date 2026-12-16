import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "./lib/session";

/**
 * First line of defence: no valid session cookie → redirect pages to /login, 401 for APIs.
 * Route handlers check the session again (getCurrentUser / requireUser), including
 * whether it was revoked by a password change.
 */
export function proxy(req: NextRequest) {
  if (verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = {
  // Everything except: login page, auth + webhook APIs, Next internals and static files.
  matcher: ["/((?!login|api/auth/|api/webhooks/|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)"],
};
