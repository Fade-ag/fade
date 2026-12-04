"use client";

import { useEffect } from "react";
import { registerFxHost, type FxTone } from "@/lib/fx";
import { createSparkEngine } from "@/lib/fx/sparks";
import { getTimeScale, prefersReducedMotion, subscribeTimeScale } from "@/lib/fx/time";

/**
 * Full-screen FX surface: spark canvas, flash tint, slow-mo vignette. Mount once per
 * layout. The nodes are appended straight to <body> so a shaken or transformed app
 * shell never offsets them. Pointer events: none.
 */

const FLASH: Record<FxTone, string> = {
  gold: "245 197 66",
  ride: "184 255 44",
  fade: "255 46 91",
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css: Partial<CSSStyleDeclaration>) {
  const node = document.createElement(tag);
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("data-fx-layer", "");
  Object.assign(node.style, { position: "fixed", inset: "0", pointerEvents: "none", ...css });
  return node;
}

export function FxLayer() {
  useEffect(() => {
    // Slow-mo: the world closes in (dark edges), and throbs on every heartbeat.
    const vignette = el("div", {
      zIndex: "84",
      opacity: "0",
      transition: "opacity 900ms cubic-bezier(0.16, 1, 0.3, 1)",
      background:
        "radial-gradient(115% 80% at 50% 46%, rgb(0 0 0 / 0) 40%, rgb(0 0 0 / 0.5) 74%, rgb(0 0 0 / 0.86) 100%)",
    });
    const throb = el("div", {
      zIndex: "85",
      opacity: "0",
      background: "radial-gradient(105% 72% at 50% 46%, rgb(0 0 0 / 0) 34%, rgb(0 0 0 / 0.6) 80%, rgb(0 0 0 / 0.9) 100%)",
    });
    const flash = el("div", { zIndex: "88", opacity: "0", mixBlendMode: "screen" });
    const canvas = el("canvas", { zIndex: "90" });
    document.body.append(vignette, throb, flash, canvas);

    const engine = createSparkEngine(canvas, getTimeScale);
    let flashAnim: Animation | null = null;
    let throbAnim: Animation | null = null;
    const beat = (urgency: number) => {
      if (getTimeScale() >= 1) return;
      throbAnim?.cancel();
      throbAnim = throb.animate([{ opacity: 0 }, { opacity: 0.55 + urgency * 0.4, offset: 0.12 }, { opacity: 0 }], {
        duration: 620,
        easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
      });
    };


    const unregister = registerFxHost({
      sparks(o) {
        engine.burst({ ...o, reduced: prefersReducedMotion() });
      },
      flash(tone) {
        const reduced = prefersReducedMotion();
        const c = FLASH[tone];
        flash.style.background = `radial-gradient(130% 95% at 50% 55%, rgb(${c} / 0.16) 0%, rgb(${c} / 0.34) 55%, rgb(${c} / 0.72) 100%)`;
        flashAnim?.cancel();
        const dilate = Math.min(2.5, 1 / getTimeScale());
        flashAnim = flash.animate(
          reduced
            ? [{ opacity: 0 }, { opacity: 0.35, offset: 0.3 }, { opacity: 0 }]
            : [{ opacity: 0 }, { opacity: 0.9, offset: 0.12 }, { opacity: 0.32, offset: 0.4 }, { opacity: 0 }],
          { duration: (reduced ? 600 : 520) * dilate, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
        );
      },
      beat: (u) => beat(u),
    });

    const syncVignette = () => {
      vignette.style.opacity = getTimeScale() < 1 ? "1" : "0";
    };
    syncVignette();
    const unsubTime = subscribeTimeScale(syncVignette);
    const onResize = () => engine.resize();
    window.addEventListener("resize", onResize);

    return () => {
      unregister();
      unsubTime();
      window.removeEventListener("resize", onResize);
      engine.destroy();
      flashAnim?.cancel();
      throbAnim?.cancel();
      vignette.remove();
      throb.remove();
      flash.remove();
      canvas.remove();
    };
  }, []);

  return null;
}
