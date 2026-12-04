import type { Metadata } from "next";
import { Suspense } from "react";
import { RanksView, type RanksTab } from "@/components/app/Ranks";
import { ListSkeleton } from "@/components/battle/Skeleton";
import { getBettorStats, getKolStats } from "@/lib/data";

export const metadata: Metadata = {
  title: "Ranks",
  description: "CT callers ranked by settled win rate. Degens ranked by PnL. Every call settled onchain by Pyth.",
  alternates: { canonical: "/ranks" },
};

type Props = { searchParams: Promise<{ tab?: string | string[] }> };

export default function RanksPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Ranks searchParams={searchParams} />
    </Suspense>
  );
}

async function Ranks({ searchParams }: Props) {
  const [{ tab }, kols, degens] = await Promise.all([searchParams, getKolStats(), getBettorStats()]);
  const initialTab: RanksTab = tab === "degens" ? "degens" : "kols";
  return <RanksView kols={kols} degens={degens} initialTab={initialTab} />;
}
