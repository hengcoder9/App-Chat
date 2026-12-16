import { authenticate, clientIp, loginBlocked, startSession } from "@/lib/auth";

export async function POST(req: Request) {
  const { email, password } = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return Response.json({ error: "Enter your email and password." }, { status: 400 });
  }
  // Limit per IP and per account, since the IP header can be faked.
  const keys = [`ip:${clientIp(req)}`, `email:${email.trim().toLowerCase()}`];
  const wait = Math.max(...keys.map(loginBlocked));
  if (wait) return Response.json({ error: `Too many attempts. Try again in ${wait} min.` }, { status: 429 });

  const user = authenticate(email, password, keys);
  if (!user) return Response.json({ error: "Wrong email or password." }, { status: 401 });
  await startSession(user);
  return Response.json({ ok: true });
}
