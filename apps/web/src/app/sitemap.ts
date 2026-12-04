import type { MetadataRoute } from "next";
import { cacheLife } from "next/cache";
import { getSitemapData } from "@/lib/data";

const SITE = (
  process.env.NEXT_PUBLIC_SITE_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3100")
).replace(/\/$/, "");

/** Landing, feed, ranks, every battle and every KOL page. Regenerated hourly in the background. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  "use cache";
  cacheLife("hours");
  const { battles, kols } = await getSitemapData();
  const now = new Date();
  return [
    { url: `${SITE}/`, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${SITE}/app`, lastModified: now, changeFrequency: "always", priority: 0.9 },
    { url: `${SITE}/ranks`, lastModified: now, changeFrequency: "hourly", priority: 0.8 },
    ...kols.map((h) => ({
      url: `${SITE}/k/${encodeURIComponent(h)}`,
      lastModified: now,
      changeFrequency: "hourly" as const,
      priority: 0.7,
    })),
    ...battles.map((b) => ({
      url: `${SITE}/b/${encodeURIComponent(b.slug)}`,
      lastModified: b.updated_at ? new Date(b.updated_at) : now,
      changeFrequency: "hourly" as const,
      priority: 0.6,
    })),
  ];
}
