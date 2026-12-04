import { connection } from "next/server";
import type { GlobalStats } from "@/lib/types";
import { supabaseServerRead } from "@/lib/supabase/server";
import { HttpError, route } from "@/lib/server/http";

/** GET /api/stats -> {totalVolume, liveCount, battles} from the global_stats view. */
export const GET = route("stats", async () => {
  await connection(); // request-time data: never prerender
  const sb = supabaseServerRead();
  if (!sb) throw new HttpError(503, "NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY are not configured");
  const { data, error } = await sb.from("global_stats").select("total_volume, live_count, battles_count").maybeSingle();
  if (error) throw new HttpError(502, "stats unavailable");
  const stats: GlobalStats = {
    totalVolume: Number(data?.total_volume ?? 0),
    liveCount: Number(data?.live_count ?? 0),
    battles: Number(data?.battles_count ?? 0),
  };
  return Response.json(stats, { headers: { "Cache-Control": "public, max-age=0, s-maxage=5, stale-while-revalidate=30" } });
});
