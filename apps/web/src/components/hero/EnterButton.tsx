"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { EchoButton } from "@/components/ui/EchoButton";
import { fx } from "@/lib/fx";
import { heroBurst, heroSignal } from "./signal";

/** ENTER APP: charges the hero trail on hover, fires a burst on press, then drops into /app. */
export function EnterButton() {
  const router = useRouter();
  const leaving = useRef(false);

  useEffect(() => {
    router.prefetch("/app");
    return () => {
      heroSignal.charge = 0;
    };
  }, [router]);

  const fire = (el: Element) => {
    heroBurst();
    fx.sparksAt(el, { tone: "gold", power: 2 });
  };

  const go = (el: Element) => {
    if (leaving.current) return;
    leaving.current = true;
    if (performance.now() - heroSignal.burstAt > 400) fire(el);
    window.setTimeout(() => router.push("/app"), 200);
  };

  return (
    <div className="w-full md:w-auto md:shrink-0">
      <EchoButton
        tone="ride"
        size="xl"
        className="w-full md:w-auto md:px-12"
        onPointerEnter={() => (heroSignal.charge = 1)}
        onPointerLeave={() => (heroSignal.charge = 0)}
        onPointerDown={(e) => {
          heroSignal.charge = 1;
          fire(e.currentTarget);
        }}
        href="/app"
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          go(e.currentTarget);
        }}
      >
        ENTER APP
      </EchoButton>
    </div>
  );
}
