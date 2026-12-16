import { createUser, needsSetup, setupAllowed, startSession, validatePassword } from "@/lib/auth";

/** Creates the first (owner) account. Disabled as soon as one account exists. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { name?: string; email?: string; password?: string; setupCode?: string };
  if (!needsSetup()) return Response.json({ error: "An account already exists. Sign in instead." }, { status: 409 });
  if (!setupAllowed(req, body.setupCode)) {
    return Response.json(
      { error: process.env.SETUP_CODE ? "Wrong setup code." : "Create the first account from http://localhost on the server, or set SETUP_CODE." },
      { status: 403 },
    );
  }
  const email = body.email?.trim() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Response.json({ error: "Enter a valid email." }, { status: 400 });
  const bad = validatePassword(body.password);
  if (bad) return Response.json({ error: bad }, { status: 400 });

  const user = createUser({ email, name: body.name ?? "", password: body.password! });
  await startSession(user);
  return Response.json({ ok: true });
}
