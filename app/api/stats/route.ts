import { requireUser } from "@/lib/auth";
import { computeStats } from "@/lib/stats";

export const dynamic = "force-dynamic";

/** GET /api/stats?days=30&platform=all|messenger|telegram&samples=1&tz=-420 */
export async function GET(req: Request) {
  const auth = await requireUser();
  if (auth instanceof Response) return auth;
  const q = new URL(req.url).searchParams;
  const platform = q.get("platform");
  const tz = Number(q.get("tz"));
  return Response.json(
    await computeStats({
      days: Number(q.get("days")) || 30,
      platform: platform === "messenger" || platform === "telegram" ? platform : "all",
      includeSamples: q.get("samples") !== "0",
      tzOffset: Number.isFinite(tz) && Math.abs(tz) <= 840 ? tz : 0,
    }),
  );
}
