import type { ReactNode } from "react";
import { FxLayer } from "@/components/app/kit";
import { TabBar } from "@/components/app/Nav";
import { Toaster } from "@/components/app/Toaster";
import { TopBar } from "@/components/app/TopBar";
import { CreateProvider } from "@/components/create/CreateContext";
import { OnlineTracker } from "@/components/live/OnlineTracker";
import { KalshiSheetHost } from "@/components/reels/KalshiSheet";
import { WalletProvider } from "@/components/wallet/WalletProvider";

/**
 * App shell for /app, /b/*, /ranks, /k/*. Wallet (Privy) and FX live here so the landing
 * page ships none of it. --top-h / --tab-h let screens size themselves to the viewport.
 * Fixed UI (tab bar, toasts) sits outside [data-fx-shake]: a transform on the shaking shell
 * would otherwise re-anchor fixed children mid-shake.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <WalletProvider>
      <CreateProvider>
        <div className="[--tab-h:calc(60px+env(safe-area-inset-bottom))] [--top-h:calc(81px+env(safe-area-inset-top))] has-[[data-ticker]:empty]:[--top-h:calc(53px+env(safe-area-inset-top))] md:[--tab-h:0px]">
          <div data-fx-shake className="flex min-h-dvh flex-col">
            <TopBar />
            <main className="flex flex-1 flex-col pb-[var(--tab-h)]">{children}</main>
          </div>
          <TabBar />
          <Toaster />
        </div>
        <FxLayer />
        <OnlineTracker />
        {/* One Kalshi sheet for every app page: reels, portfolio cards, video docks. */}
        <KalshiSheetHost />
      </CreateProvider>
    </WalletProvider>
  );
}
