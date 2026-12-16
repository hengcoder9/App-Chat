import { TOO_MANY_ATTEMPTS, authenticate, clearAttempts, clientIp, countAttempt, startSession } from "@/lib/auth";
import { loadSettings } from "@/lib/config";

export async function POST(req: Request) {
  await loadSettings();
  const { email, password } = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return Response.json({ error: "Enter your email and password." }, { status: 400 });
  }
  // Limit per IP and per account, since the IP header can be faked. Counted before the password
  // is checked, atomically, so parallel requests can't get around it.
  const keys = [`ip:${clientIp(req)}`, `email:${email.trim().toLowerCase()}`];
  if (await countAttempt(keys)) return Response.json({ error: TOO_MANY_ATTEMPTS }, { status: 429 });

  const user = await authenticate(email, password);
  if (!user) return Response.json({ error: "Wrong email or password." }, { status: 401 });
  await clearAttempts(keys);
  await startSession(user);
  return Response.json({ ok: true });
}
