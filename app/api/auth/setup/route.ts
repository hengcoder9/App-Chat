import { clientIp, createUser, needsSetup, setupAllowed, startSession, validatePassword } from "@/lib/auth";
import { loadSettings } from "@/lib/config";
import { onVercel } from "@/lib/deploy-env";
import { isDuplicateKey, kvDel, kvIncr } from "@/lib/store";
import { tr } from "@/lib/i18n";
import { server } from "@/lib/i18n/server";
import { getLang } from "@/lib/i18n/server-lang";
import { passwordError } from "@/app/api/admin/users/password-error";

const WINDOW_MS = 15 * 60_000;
const CLAIM = "setupclaim";

/** Creates the first (owner) account. Disabled as soon as one account exists. */
export async function POST(req: Request) {
  await loadSettings();
  const lang = await getLang();
  const body = (await req.json().catch(() => ({}))) as { name?: string; email?: string; password?: string; setupCode?: string };
  if (!(await needsSetup())) return Response.json({ error: tr(lang, server.accountExists) }, { status: 409 });
  // On a public URL, guessing SETUP_CODE must be slow.
  if ((await kvIncr(`setupip:${clientIp(req)}`, WINDOW_MS)) > 10) {
    return Response.json({ error: tr(lang, server.tooManyAttempts) }, { status: 429 });
  }
  if (!(await setupAllowed(req, body.setupCode))) {
    const how = onVercel()
      ? tr(lang, server.setupCodeOnVercel)
      : tr(lang, server.setupFromLocalhost);
    return Response.json({ error: process.env.SETUP_CODE ? tr(lang, server.wrongSetupCode) : how }, { status: 403 });
  }
  const email = body.email?.trim() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ error: tr(lang, server.enterValidEmail) }, { status: 400 });
  const bad = validatePassword(body.password);
  if (bad) return Response.json({ error: passwordError(body.password, bad, lang) }, { status: 400 });

  // Only one setup at a time, across instances (a double click, two tabs): the other gets "wait".
  if ((await kvIncr(CLAIM, 60_000)) !== 1) {
    return Response.json({ error: tr(lang, server.firstAccountBeingCreated) }, { status: 409 });
  }
  try {
    if (!(await needsSetup())) return Response.json({ error: tr(lang, server.accountExists) }, { status: 409 });
    let user;
    try {
      user = await createUser({ email, name: body.name ?? "", password: body.password!, role: "admin" });
    } catch (e) {
      if (isDuplicateKey(e)) return Response.json({ error: tr(lang, server.thatAccountExists) }, { status: 409 });
      throw e;
    }
    await startSession(user);
    return Response.json({ ok: true });
  } finally {
    await kvDel(CLAIM).catch(() => {});
  }
}
