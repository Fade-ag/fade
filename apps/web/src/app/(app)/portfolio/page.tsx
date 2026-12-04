import type { Metadata } from "next";
import { PortfolioView } from "@/components/portfolio/PortfolioView";

export const metadata: Metadata = {
  title: "Portfolio",
  description: "Your bags, live: Solana wallet, stocks and FADE bets on one arcade chart.",
  alternates: { canonical: "/portfolio" },
  robots: { index: false, follow: true },
};

/** Static shell; everything personal loads client-side with the Privy identity token. */
export default function PortfolioPage() {
  return <PortfolioView />;
}
