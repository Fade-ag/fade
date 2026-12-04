import { Wordmark } from "@/components/brand/Wordmark";
import { FxLayer } from "@/components/fx/FxLayer";
import { EnterButton } from "@/components/hero/EnterButton";
import { HeroStage } from "@/components/hero/HeroStage";
import { LivePill } from "@/components/hero/LivePill";
import { LiveStrip } from "@/components/hero/LiveStrip";

export default function Home() {
  return (
    <main className="relative isolate flex h-[100dvh] min-h-[540px] flex-col overflow-hidden bg-ink">
      <HeroStage />

      <div className="relative z-10 pt-[env(safe-area-inset-top)]">
        <LiveStrip />
        <header className="flex items-center justify-between px-5 pt-5 md:px-10 md:pt-8">
          <Wordmark className="h-[17px] w-auto text-fg md:h-[21px]" />
          <LivePill />
        </header>
      </div>

      <div className="relative z-10 mt-auto flex flex-col gap-5 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:flex-row md:items-end md:justify-between md:gap-10 md:px-10 md:pb-10">
        <h1 className="type-display text-[clamp(28px,8.2vw,40px)] leading-[0.9] md:text-[clamp(44px,5.3vw,88px)]">
          <span className="block whitespace-nowrap">BACK THE CALL.</span>
          <span className="block whitespace-nowrap">
            OR <span className="text-transparent [-webkit-text-stroke:0.035em_var(--color-fade)]">FADE</span> IT.
          </span>
        </h1>
        <EnterButton />
      </div>
      <FxLayer />
    </main>
  );
}
