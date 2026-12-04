import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { Suspense } from "react";
import { KolView } from "@/components/app/KolView";
import { ListSkeleton } from "@/components/battle/Skeleton";
import { getKol } from "@/lib/data";
import { losses, winRatePct } from "@/lib/data/shape";
import { usd } from "@/lib/format";

type Props = { params: Promise<{ handle: string }> };

function clean(raw: string) {
  let h = raw;
  try {
    h = decodeURIComponent(raw);
  } catch {
    // keep raw
  }
  return h.replace(/^@/, "").toLowerCase();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { handle } = await params;
  const kol = await getKol(clean(handle));
  if (!kol) return { title: "KOL not found", robots: { index: false } };
  const s = kol.stats;
  const rate = s ? winRatePct(s) : null;
  const record = s
    ? [`${s.wins}W–${losses(s)}L`, rate != null ? `${Math.round(rate)}% win rate` : null, `${usd(s.volume, { compact: true })} volume`]
        .filter(Boolean)
        .join(" · ")
    : `${kol.battles.length} calls`;
  const title = `@${kol.handle} call record`;
  const description = `${record}. Every @${kol.handle} price call on FADE, settled onchain by Pyth.`;
  return {
    title,
    description,
    alternates: { canonical: `/k/${kol.handle}` },
    openGraph: { title, description, url: `/k/${kol.handle}`, type: "profile" },
    twitter: { card: "summary", title, description },
  };
}

export default function KolPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton rows={4} title={false} />}>
      <Kol params={params} />
    </Suspense>
  );
}

async function Kol({ params }: Props) {
  const { handle: raw } = await params;
  const handle = clean(raw);
  if (handle !== raw) permanentRedirect(`/k/${handle}`);
  const kol = await getKol(handle);
  if (!kol) notFound();
  return <KolView handle={kol.handle} stats={kol.stats} profile={kol.profile} battles={kol.battles} />;
}
