import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BattleView } from "@/components/battle/BattleView";
import { BattleSkeleton } from "@/components/battle/Skeleton";
import { getBattle } from "@/lib/data";
import { pot, resultLabel, targetLine } from "@/lib/data/shape";
import { mult, usd } from "@/lib/format";
import { multipliers } from "@/lib/wallet/math";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const b = await getBattle(slug);
  if (!b) return { title: "Battle not found", robots: { index: false } };

  const who = b.kol_handle ? `@${b.kol_handle}` : "Anon";
  const title = `${who}: ${targetLine(b)}`;
  const m = multipliers(b.ride_pool, b.fade_pool);
  const state = resultLabel(b) ?? `RIDE ${mult(m.ride)} · FADE ${mult(m.fade)}`;
  const description = [b.call_text ? `“${b.call_text}”` : null, `${state} · POT ${usd(pot(b))}`].filter(Boolean).join(" ");
  const image = `/api/og/battle/${encodeURIComponent(b.slug)}`;
  const url = `/b/${encodeURIComponent(b.slug)}`;

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      url,
      title,
      description,
      images: [{ url: image, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default function BattlePage({ params }: Props) {
  return (
    <Suspense fallback={<BattleSkeleton />}>
      <Battle params={params} />
    </Suspense>
  );
}

async function Battle({ params }: Props) {
  const { slug } = await params;
  const battle = await getBattle(slug);
  if (!battle) notFound();
  return <BattleView initial={battle} />;
}
