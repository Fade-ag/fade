import Link from "next/link";
import { Wordmark } from "@/components/brand/Wordmark";
import { CreateButton } from "@/components/create/CreateButton";
import { BalanceChip, FaucetButton } from "@/components/wallet/BalanceChip";
import { ConnectButton } from "@/components/wallet/ConnectButton";
import { LiveTicker } from "./kit";
import { TopNav } from "./Nav";
import { SoundToggle } from "./SoundToggle";

/**
 * Slim app bar (52px) + the live ticker strip (28px), edge-anchored like the landing:
 * wordmark + nav on the left edge, money + wallet on the right. The strip collapses while
 * the ticker has nothing to show (the shell shrinks --top-h to match).
 */
export function TopBar() {
  return (
    <header className="sticky top-0 z-50 border-b border-line bg-ink/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="flex h-[52px] items-center gap-2 px-4 md:gap-3 md:px-8">
        <Link href="/" aria-label="FADE home" className="mr-2 -ml-1 inline-flex h-9 items-center px-1 text-fg">
          <Wordmark className="h-[15px] w-auto md:h-[17px]" />
        </Link>
        <TopNav />
        <div className="ml-auto flex items-center gap-1.5 md:gap-2">
          <BalanceChip />
          <span className="hidden empty:hidden lg:inline-flex">
            <FaucetButton />
          </span>
          <span className="hidden md:inline-flex">
            <CreateButton />
          </span>
          <SoundToggle />
          <ConnectButton />
        </div>
      </div>
      <div data-ticker className="h-[28px] overflow-hidden border-t border-line empty:hidden">
        <LiveTicker />
      </div>
    </header>
  );
}
