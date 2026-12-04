import type { Metadata } from "next";
import { Suspense } from "react";
import { ReelFeed } from "@/components/battle/ReelFeed";
import { ReelSkeleton } from "@/components/battle/Skeleton";
import { listBattles } from "@/lib/data";
import { normalizeTag } from "@/lib/reels/href";
import { listReels } from "@/lib/reels/server";

export const metadata: Metadata = {
  title: "Live",
  description: "Live CT price calls. RIDE the call or FADE it. Settled onchain by Pyth.",
  alternates: { canonical: "/app" },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function ExplorePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <h1 className="sr-only">Live battles</h1>
      <Suspense fallback={<ReelSkeleton />}>
        <Feed searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Feed({ searchParams }: { searchParams: SearchParams }) {
  const raw = (await searchParams).tag;
  const tag = normalizeTag(typeof raw === "string" ? raw : null);
  const [battles, reels] = await Promise.all([listBattles("hot", 30), listReels(tag)]);
  return <ReelFeed key={tag ?? "all"} initial={battles} initialFilter="hot" reels={reels} />;
}
