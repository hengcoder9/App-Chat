import { cfg } from "./config";

export const STATE_COOKIE = "fb_oauth_state";

/** Must match a "Valid OAuth Redirect URI" in the Meta app's Facebook Login settings. */
export function redirectUri(req: Request) {
  const base = cfg("PUBLIC_URL").replace(/\/$/, "") || new URL(req.url).origin;
  return `${base}/api/messenger/callback`;
}
