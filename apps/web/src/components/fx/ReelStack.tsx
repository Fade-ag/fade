"use client";

import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type AnimationPlaybackControls,
  type MotionValue,
} from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { prefersReducedMotion } from "@/lib/fx/time";
import { sfx } from "@/lib/sfx";

export interface ReelContext {
  active: boolean;
  index: number;
}

export interface ReelStackProps<T> {
  items: T[];
  getKey: (item: T, index: number) => string;
  render: (item: T, ctx: ReelContext) => ReactNode;
  onActiveChange?: (index: number, item: T) => void;
  initialIndex?: number;
  /** Slides holding a third-party player (YouTube): no depth shade is drawn over them, per its embed rules. */
  bare?: (item: T) => boolean;
  /** Fills its parent (height: var(--reel-h, 100%)); size the parent or set --reel-h. */
  className?: string;
}

/** Gesture tuning. Units: reels (index space) unless noted. */
const SLOP_PX = 8;
const FLICK = 0.55; // reels per second
const DISTANCE = 0.26; // fraction of a reel
const MAX_TILT = 32; // deg
const DEPTH = 170; // px
const SPRING = { type: "spring" as const, stiffness: 270, damping: 33, mass: 1, restDelta: 0.0004 };
const SPRING_REDUCED = { type: "spring" as const, stiffness: 520, damping: 52, mass: 1, restDelta: 0.001 };
const HINT_KEY = "fade:reels-hint";

const NO_SWIPE = "[data-no-swipe], input, textarea, select, [contenteditable=''], [contenteditable='true']";
const NO_KEYS = `${NO_SWIPE}, [role='slider'], [role='listbox'], [role='menu']`;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const rubber = (over: number) => (1 - 1 / (over * 0.9 + 1)) * 0.32;

/**
 * Full-height vertical reels with spring physics and 3D transitions: the reel leaving
 * hinges back on its edge while the next one swings in, both falling away in depth.
 * Drag/flick, wheel (one reel per gesture), ↑/↓ and j/k. Renders only active ±2.
 */
export function ReelStack<T>({ items, getKey, render, onActiveChange, initialIndex = 0, bare, className }: ReelStackProps<T>) {
  const count = items.length;
  const [index, setIndex] = useState(() => clamp(Math.round(initialIndex), 0, Math.max(0, count - 1)));
  const progress = useMotionValue(index);
  const rootRef = useRef<HTMLDivElement>(null);
  const anim = useRef<AnimationPlaybackControls | null>(null);
  const drag = useRef<{
    id: number;
    x0: number;
    y0: number;
    start: number;
    base: number;
    dragging: boolean;
    samples: [number, number][];
  } | null>(null);
  const reduced = useReducedMotion() ?? false;

  // Keep the reader on the same battle when the list changes around it.
  const [prevItems, setPrevItems] = useState(items);
  const [activeKey, setActiveKey] = useState(() => (count ? getKey(items[index], index) : null));
  let active = clamp(index, 0, Math.max(0, count - 1));
  if (prevItems !== items) {
    setPrevItems(items);
    const found = activeKey == null ? -1 : items.findIndex((it, i) => getKey(it, i) === activeKey);
    const next = found >= 0 ? found : active;
    if (next !== index) setIndex(next);
    active = next;
  }

  // Latest values for the imperative handlers.
  const live = useRef({ active, count, items, onActiveChange, getKey });
  useLayoutEffect(() => {
    live.current = { active, count, items, onActiveChange, getKey };
  });

  // Snap the motion value if the index moved without an animation (list change, clamp).
  useLayoutEffect(() => {
    if (!anim.current && !drag.current?.dragging && Math.abs(progress.get() - active) > 0.001) progress.jump(active);
  }, [active, progress]);

  const settle = useCallback(
    (to: number, velocity = 0) => {
      const { count: n, active: cur, items: list, onActiveChange: cb, getKey: key } = live.current;
      if (n === 0) return;
      const target = clamp(to, 0, n - 1);
      anim.current?.stop();
      const controls = animate(progress, target, { ...(prefersReducedMotion() ? SPRING_REDUCED : SPRING), velocity });
      anim.current = controls;
      void controls.then(() => {
        if (anim.current === controls) anim.current = null;
      });
      if (target !== cur) {
        sfx.swipe(target > cur ? 1 : -1);
        setIndex(target);
        setActiveKey(key(list[target], target));
        live.current.active = target;
        cb?.(target, list[target]);
        try {
          window.localStorage.setItem(HINT_KEY, "1");
        } catch {
          // ignore
        }
      }
    },
    [progress],
  );

  // ---- drag / flick
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as Element).closest?.(NO_SWIPE)) return;
    const p = progress.get();
    drag.current = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      start: p,
      base: Math.round(p),
      dragging: false,
      samples: [[e.timeStamp, e.clientY]],
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.dragging) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
        drag.current = null; // horizontal gesture: leave it to the content
        return;
      }
      if (Math.abs(dy) < SLOP_PX) return;
      d.dragging = true;
      d.y0 = e.clientY;
      anim.current?.stop();
      anim.current = null;
      d.start = progress.get();
      d.base = Math.round(d.start);
      rootRef.current?.setPointerCapture?.(e.pointerId);
    }
    const h = rootRef.current?.clientHeight || window.innerHeight;
    const n = live.current.count;
    let p = d.start - (e.clientY - d.y0) / h;
    p = clamp(p, d.base - 1, d.base + 1);
    if (p < 0) p = -rubber(-p);
    else if (p > n - 1) p = n - 1 + rubber(p - (n - 1));
    progress.set(p);
    d.samples.push([e.timeStamp, e.clientY]);
    while (d.samples.length > 2 && e.timeStamp - d.samples[0][0] > 90) d.samples.shift();
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.dragging) return;
    swallowNextClick(rootRef.current);
    const h = rootRef.current?.clientHeight || window.innerHeight;
    const first = d.samples[0];
    const lastS = d.samples[d.samples.length - 1];
    const dtMs = Math.max(1, lastS[0] - first[0]);
    const vel = cancelled ? 0 : (-(lastS[1] - first[1]) / dtMs) * (1000 / h); // reels / s
    const p = progress.get();
    const moved = p - d.base;
    let to = d.base;
    if (Math.abs(vel) > FLICK && Math.sign(vel) === Math.sign(moved || vel)) to = d.base + Math.sign(vel);
    else if (Math.abs(moved) > DISTANCE) to = d.base + Math.sign(moved);
    settle(to, clamp(vel, -8, 8));
  };

  // ---- wheel: one reel per gesture, momentum tails ignored
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const w = { acc: 0, lastT: -1e9, stepT: -1e9, stepped: false };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return; // pinch-zoom on trackpads
      if ((e.target as Element).closest?.(NO_SWIPE)) return;
      e.preventDefault();
      if (drag.current?.dragging) return;
      const now = e.timeStamp;
      const h = root.clientHeight || window.innerHeight;
      const dy = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaMode === 2 ? e.deltaY * h : e.deltaY;
      const since = now - w.lastT;
      w.lastT = now;
      if (since > 200) {
        w.acc = 0;
        w.stepped = false;
      }
      if (w.stepped && now - w.stepT < 1000) return;
      if (w.stepped) {
        w.stepped = false;
        w.acc = 0;
      }
      w.acc += dy;
      if (Math.abs(w.acc) >= 42) {
        const dir = Math.sign(w.acc);
        w.acc = 0;
        w.stepped = true;
        w.stepT = now;
        settle(live.current.active + dir, dir * 1.2);
      }
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, [settle]);

  // ---- keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if ((e.target as Element | null)?.closest?.(NO_KEYS)) return;
      const k = e.key;
      const dir = k === "ArrowDown" || k === "j" || k === "PageDown" ? 1 : k === "ArrowUp" || k === "k" || k === "PageUp" ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      settle(live.current.active + dir, dir * 1.5);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settle]);

  // ---- one-time peek: show there is a next reel
  useEffect(() => {
    if (count < 2 || prefersReducedMotion()) return;
    let seen = "1";
    try {
      seen = window.localStorage.getItem(HINT_KEY) ?? "";
    } catch {
      // ignore
    }
    if (seen) return;
    const t = window.setTimeout(() => {
      if (drag.current || anim.current || live.current.active !== 0) return;
      const controls = animate(progress, [0, 0.085, 0], { duration: 0.9, times: [0, 0.4, 1], ease: ["easeOut", "easeInOut"] });
      anim.current = controls;
      void controls.then(() => {
        if (anim.current === controls) anim.current = null;
      });
      try {
        window.localStorage.setItem(HINT_KEY, "1");
      } catch {
        // ignore
      }
    }, 1600);
    return () => window.clearTimeout(t);
  }, [count, progress]);

  useEffect(() => () => anim.current?.stop(), []);

  const lo = Math.max(0, active - 2);
  const hi = Math.min(count - 1, active + 2);
  const slides: number[] = [];
  for (let i = lo; i <= hi; i++) slides.push(i);

  return (
    <div
      ref={rootRef}
      className={cn("relative w-full overflow-hidden bg-[#030405] select-none", className)}
      style={{
        height: "var(--reel-h, 100%)",
        perspective: "1100px",
        perspectiveOrigin: "50% 50%",
        touchAction: "pan-x pinch-zoom",
        overscrollBehavior: "contain",
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endDrag(e, false)}
      onPointerCancel={(e) => endDrag(e, true)}
    >
      {slides.map((i) => (
        <Slide key={getKey(items[i], i)} i={i} progress={progress} active={i === active} reduced={reduced} shaded={!bare?.(items[i])}>
          {render(items[i], { active: i === active, index: i })}
        </Slide>
      ))}
    </div>
  );
}

function Slide({
  i,
  progress,
  active,
  reduced,
  shaded,
  children,
}: {
  i: number;
  progress: MotionValue<number>;
  active: boolean;
  reduced: boolean;
  shaded: boolean;
  children: ReactNode;
}) {
  const transform = useTransform(progress, (p) => {
    const d = clamp(i - p, -2, 2);
    if (reduced) return `translate3d(0, ${(d * 100).toFixed(3)}%, 0)`;
    const ad = Math.min(1, Math.abs(d));
    const tilt = -clamp(d, -1, 1) * MAX_TILT;
    const scale = 1 - ad * 0.07;
    return `translate3d(0, ${(d * 100).toFixed(3)}%, ${(-ad * DEPTH).toFixed(1)}px) rotateX(${tilt.toFixed(3)}deg) scale(${scale.toFixed(4)})`;
  });
  const origin = useTransform(progress, (p) => (i - p < 0 ? "50% 100%" : "50% 0%"));
  const shade = useTransform(progress, (p) => Math.min(0.78, Math.abs(i - p) * 0.85));
  const sheen = useTransform(progress, (p) => {
    const ad = Math.abs(i - p);
    return reduced ? 0 : Math.max(0, Math.min(ad, 1 - ad)) * 0.9;
  });
  const z = useTransform(progress, (p) => 10 - Math.round(Math.abs(i - p) * 4));

  return (
    <motion.section
      className="absolute inset-0 overflow-hidden bg-ink [backface-visibility:hidden] [contain:layout_paint]"
      style={{ transform, transformOrigin: origin, zIndex: z, willChange: "transform" }}
      aria-hidden={!active}
      inert={!active}
    >
      {children}
      {/* depth shading + a thin specular edge while the reel is moving */}
      {shaded && <motion.div aria-hidden className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: shade }} />}
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.5),transparent)]"
        style={{ opacity: sheen }}
      />
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.35),transparent)]"
        style={{ opacity: sheen }}
      />
    </motion.section>
  );
}

/** Stops the click that follows a drag from reaching links/buttons under the finger. */
function swallowNextClick(root: HTMLElement | null) {
  if (!root) return;
  const stop = (ev: Event) => {
    ev.stopPropagation();
    ev.preventDefault();
  };
  root.addEventListener("click", stop, { capture: true, once: true });
  window.setTimeout(() => root.removeEventListener("click", stop, { capture: true }), 60);
}
