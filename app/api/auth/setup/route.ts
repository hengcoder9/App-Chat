import { clientIp, createUser, needsSetup, setupAllowed, startSession, validatePassword } from "@/lib/auth";
import { loadSettings } from "@/lib/config";
import { onVercel } from "@/lib/deploy-env";
import { isDuplicateKey, kvDel, kvIncr } from "@/lib/store";

const WINDOW_MS = 15 * 60_000;
const CLAIM = "setupclaim";

/** Creates the first (owner) account. Disabled as soon as one account exists. */
export async function POST(req: Request) {
  await loadSettings();
  const body = (await req.json().catch(() => ({}))) as { name?: string; email?: string; password?: string; setupCode?: string };
  if (!(await needsSetup())) return Response.json({ error: "An account already exists. Sign in instead." }, { status: 409 });
  // On a public URL, guessing SETUP_CODE must be slow.
  if ((await kvIncr(`setupip:${clientIp(req)}`, WINDOW_MS)) > 10) {
    return Response.json({ error: "Too many attempts. Try again in 15 minutes." }, { status: 429 });
  }
  if (!(await setupAllowed(req, body.setupCode))) {
    const how = onVercel()
      ? "On Vercel, set SETUP_CODE in the project's environment variables, redeploy, and enter it here."
      : "Create the first account from http://localhost on the server, or set SETUP_CODE.";
    return Response.json({ error: process.env.SETUP_CODE ? "Wrong setup code." : how }, { status: 403 });
  }
  const email = body.email?.trim() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ error: "Enter a valid email." }, { status: 400 });
  const bad = validatePassword(body.password);
  if (bad) return Response.json({ error: bad }, { status: 400 });

  // Only one setup at a time, across instances (a double click, two tabs): the other gets "wait".
  if ((await kvIncr(CLAIM, 60_000)) !== 1) {
    return Response.json({ error: "The first account is being created right now. Wait a moment, then sign in." }, { status: 409 });
  }
  try {
    if (!(await needsSetup())) return Response.json({ error: "An account already exists. Sign in instead." }, { status: 409 });
    let user;
    try {
      user = await createUser({ email, name: body.name ?? "", password: body.password!, role: "admin" });
    } catch (e) {
      if (isDuplicateKey(e)) return Response.json({ error: "That account already exists. Sign in instead." }, { status: 409 });
      throw e;
    }
    await startSession(user);
    return Response.json({ ok: true });
  } finally {
    await kvDel(CLAIM).catch(() => {});
  }
}
