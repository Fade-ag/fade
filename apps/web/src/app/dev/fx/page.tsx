import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FxPlayground } from "@/components/fx/dev/FxPlayground";

export const metadata: Metadata = { title: "FX LAB", robots: { index: false, follow: false } };

/** Dev-only playground for the FX kit. 404 in production. */
export default function FxDevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <FxPlayground />;
}
