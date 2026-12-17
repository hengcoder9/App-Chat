import { requireActiveUser } from "@/lib/billing";
import { APP_OWNER, EVERYONE, canSeeOwner, ownerOf } from "@/lib/owner-of";
import { ownerMaps } from "@/lib/ownership";
import { computeStats } from "@/lib/stats";
import { listUsers } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/stats?days=30&platform=all|messenger|telegram&samples=1&tz=-420[&owner=<user id>]
 * Counts only the chats this user can see. owner (admins): only that person's chats.
 */
export async function GET(req: Request) {
  const auth = await requireActiveUser();
  if (auth instanceof Response) return auth;
  const q = new URL(req.url).searchParams;
  const platform = q.get("platform");
  const tz = Number(q.get("tz"));
  const admin = auth.role === "admin";
  const [maps, users] = await Promise.all([ownerMaps(), admin ? listUsers() : Promise.resolve([])]);
  const owner = admin ? q.get("owner") : null;
  const stats = await computeStats({
    days: Number(q.get("days")) || 30,
    platform: platform === "messenger" || platform === "telegram" ? platform : "all",
    includeSamples: q.get("samples") !== "0",
    tzOffset: Number.isFinite(tz) && Math.abs(tz) <= 840 ? tz : 0,
    visible: owner ? (c) => ownerOf(c, maps) === owner : (c) => canSeeOwner(auth, ownerOf(c, maps)),
  });
  if (admin) {
    // The member filter is only worth showing when chats belong to more than one person.
    const ids = new Set([...Object.values(maps.tg), ...Object.values(maps.pages)].filter((id) => id !== APP_OWNER && id !== EVERYONE));
    const owners = users.filter((u) => ids.has(u.id)).map((u) => ({ id: u.id, name: u.name }));
    if (owners.length > 1) stats.owners = owners;
  }
  return Response.json(stats);
}
