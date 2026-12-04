"use client";

import { Environment, Lightformer, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, ChromaticAberration, EffectComposer, Noise, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode, type BloomEffect, type ChromaticAberrationEffect } from "postprocessing";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { heroSignal } from "./signal";
import { buildWordmark } from "./wordmark3d";

const CAM_Z = 12;
const FOV = 30;
const LINKS = 32; // lag-chain length: how far back in time the tail reaches
const RAMP = 64;

/** Echo trail tuning (lengths are multiples of the wordmark width). */
const T = {
  headLambda: 7,
  linkLambda: 14,
  baseSpeed: 2.6, // echoes emitted per second at rest
  turns: 0.72,
  radius: 0.2,
  depth: 1.15,
  twist: 0.6,
  grow: 0.24,
  spin: 0.42, // whole spiral rotation speed (rad/s)
};

type Props = { anchor: RefObject<HTMLElement | null>; onReady: () => void };

export default function HeroCanvas({ anchor, onReady }: Props) {
  const [dpr, setDpr] = useState(() => Math.min(1.75, window.devicePixelRatio || 1));
  const [low, setLow] = useState(false);
  const declines = useRef(0);
  const bloom = useRef<BloomEffect>(null);
  const aberration = useRef<ChromaticAberrationEffect>(null);

  return (
    <Canvas
      dpr={dpr}
      camera={{ position: [0, 0, CAM_Z], fov: FOV, near: 0.1, far: 80 }}
      gl={{ antialias: false, alpha: false, stencil: false, powerPreference: "high-performance" }}
      aria-hidden
    >
      <color attach="background" args={["#07080a"]} />
      {/* drei counts every incline as a "flip", so a steady 60/120 fps device used to hit the
          fallback after ~10 s. The upper bound is out of reach: we only ever step down, on real drops. */}
      <PerformanceMonitor
        bounds={(hz) => [Math.min(45, hz * 0.75), Infinity]}
        onDecline={() => {
          declines.current += 1;
          setDpr(1);
          if (declines.current >= 2) setLow(true);
        }}
      />
      <Studio />
      <Wordmark3D anchor={anchor} low={low} onReady={onReady} bloom={bloom} aberration={aberration} />
      <EffectComposer multisampling={low ? 0 : 4}>
        <Bloom ref={bloom} mipmapBlur intensity={0.9} luminanceThreshold={0.34} luminanceSmoothing={0.25} radius={0.68} />
        <ChromaticAberration ref={aberration} radialModulation modulationOffset={0.15} offset={[0, 0]} />
        <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        <Vignette offset={0.28} darkness={0.78} />
        <Noise opacity={0.02} />
      </EffectComposer>
    </Canvas>
  );
}

/** Studio lighting baked once into the env map: lime left, crimson right, white top. */
function Studio() {
  return (
    <Environment frames={1} resolution={256}>
      <color attach="background" args={["#030405"]} />
      <Lightformer form="rect" color="#ffffff" intensity={2.4} position={[0, 6, 5]} scale={[16, 1.6, 1]} />
      {/* Behind the camera: what the letter faces mirror. Strips slide across them as the word turns. */}
      <Lightformer form="rect" color="#c9d1dc" intensity={0.22} position={[0, 0, 9]} scale={[26, 7, 1]} />
      <Lightformer form="rect" color="#ffffff" intensity={1.5} position={[-1.9, 0, 8.9]} scale={[0.7, 9, 1]} />
      <Lightformer form="rect" color="#ffffff" intensity={2.6} position={[0.8, 0, 8.9]} scale={[1.5, 9, 1]} />
      <Lightformer form="rect" color="#eef2f7" intensity={1.1} position={[3.5, 0, 8.8]} scale={[0.5, 9, 1]} />
      <Lightformer form="rect" color="#b8ff2c" intensity={6} position={[-8, 0.5, 2]} scale={[3, 10, 1]} />
      <Lightformer form="rect" color="#ff2e5b" intensity={6} position={[8, -0.5, 2]} scale={[3, 10, 1]} />
      <Lightformer form="rect" color="#ffffff" intensity={1.2} position={[0, -7, 1]} scale={[12, 1, 1]} />
    </Environment>
  );
}

function smooth(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const damp = THREE.MathUtils.damp;

/** Lime -> crimson, interpolated in sRGB to match echoColor() in the DOM. */
const ramp = (() => {
  const a = new THREE.Color().setRGB(184 / 255, 255 / 255, 44 / 255, THREE.SRGBColorSpace);
  const b = new THREE.Color().setRGB(255 / 255, 46 / 255, 91 / 255, THREE.SRGBColorSpace);
  const sa = a.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  const sb = b.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  return Array.from({ length: RAMP }, (_, i) => {
    const t = i / (RAMP - 1);
    return new THREE.Color().setRGB(
      sa.r + (sb.r - sa.r) * t,
      sa.g + (sb.g - sa.g) * t,
      sa.b + (sb.b - sa.b) * t,
      THREE.SRGBColorSpace,
    );
  });
})();

function Wordmark3D({
  anchor,
  low,
  onReady,
  bloom,
  aberration,
}: Props & {
  low: boolean;
  bloom: RefObject<BloomEffect | null>;
  aberration: RefObject<ChromaticAberrationEffect | null>;
}) {
  const size = useThree((s) => s.size);
  const gl = useThree((s) => s.gl);
  const compact = size.width < 700;
  const count = low ? 12 : compact ? 16 : 22;

  const { mesh, outline } = useMemo(() => buildWordmark(low ? 6 : 10), [low]);
  const chrome = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: "#eef1f5",
        metalness: 1,
        roughness: 0.09,
        clearcoat: 0.6,
        clearcoatRoughness: 0.1,
        envMapIntensity: 1.35,
      }),
    [],
  );

  const echoes = useMemo(() => {
    const group = new THREE.Group();
    const items = Array.from({ length: count }, () => {
      const m = new LineMaterial({
        color: 0xffffff,
        linewidth: 1.5,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        worldUnits: false,
      });
      const line = new LineSegments2(outline, m);
      line.frustumCulled = false;
      group.add(line);
      return line;
    });
    return { group, items };
  }, [outline, count]);

  useEffect(
    () => () => {
      for (const l of echoes.items) (l.material as LineMaterial).dispose();
    },
    [echoes],
  );
  useEffect(
    () => () => {
      mesh.dispose();
      outline.dispose();
    },
    [mesh, outline],
  );
  useEffect(() => () => chrome.dispose(), [chrome]);

  // Line widths are in CSS pixels.
  useLayoutEffect(() => {
    for (const l of echoes.items) (l.material as LineMaterial).resolution.set(size.width, size.height);
  }, [echoes, size.width, size.height]);

  // Fit the 3D wordmark onto the server-rendered poster so the crossfade lines up.
  const layout = useRef({ x: 0, y: 0, w: 4, portrait: false });
  useLayoutEffect(() => {
    const el = anchor.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const c = gl.domElement.getBoundingClientRect();
    if (!c.width || !c.height) return;
    const hh = 2 * CAM_Z * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const ww = hh * (c.width / c.height);
    layout.current = {
      x: ((r.left + r.width / 2 - c.left) / c.width - 0.5) * ww,
      y: -((r.top + r.height / 2 - c.top) / c.height - 0.5) * hh,
      w: (r.width / c.width) * ww,
      portrait: c.height > c.width * 1.1,
    };
  }, [anchor, gl, size.width, size.height]);

  // Pointer (desktop/touch) and tilt (Android; iOS needs a permission prompt, so it idles).
  const input = useRef({ x: 0, y: 0, at: -1e9, gx: 0, gy: 0, gyroAt: -1e9, base: null as number | null });
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const p = input.current;
      p.x = (e.clientX / window.innerWidth) * 2 - 1;
      p.y = -((e.clientY / window.innerHeight) * 2 - 1);
      p.at = performance.now();
    };
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.gamma == null || e.beta == null) return;
      const p = input.current;
      p.base ??= e.beta;
      p.gx = THREE.MathUtils.clamp(e.gamma / 28, -1, 1);
      p.gy = THREE.MathUtils.clamp((p.base - e.beta) / 28, -1, 1);
      p.gyroAt = performance.now();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: unknown } | undefined;
    const tilt = !!DOE && typeof DOE.requestPermission !== "function";
    if (tilt) window.addEventListener("deviceorientation", onTilt, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (tilt) window.removeEventListener("deviceorientation", onTilt);
    };
  }, []);

  const head = useRef<THREE.Group>(null);
  const chain = useMemo(() => Array.from({ length: LINKS }, () => [0, 0, 0, 0]), []);
  const sim = useRef({
    time: 0,
    flow: 0,
    speed: T.baseSpeed,
    spread: 1,
    px: 0,
    py: 0,
    unfurl: 0,
    frames: 0,
    ready: false,
    nextKick: 1.4,
    kickAt: -10,
    charge: 0,
  });

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 1 / 24);
    const s = sim.current;
    const L = layout.current;
    const W = L.w;
    const now = performance.now();
    s.time += dt;

    // Where the head wants to look: pointer, then tilt, then an idle figure-eight.
    const inp = input.current;
    let tx: number;
    let ty: number;
    if (now - inp.at < 2600) {
      tx = inp.x;
      ty = inp.y;
    } else if (now - inp.gyroAt < 1200) {
      tx = inp.gx;
      ty = inp.gy;
    } else {
      tx = Math.sin(s.time * 0.55) * 0.62;
      ty = Math.sin(s.time * 0.41 + 1.3) * 0.46;
    }
    s.px = damp(s.px, tx, 4, dt);
    s.py = damp(s.py, ty, 4, dt);

    // Beat: a kick every ~1.6-3s, like a live stream's pulse.
    if (s.time > s.nextKick) {
      s.kickAt = s.time;
      s.nextKick = s.time + 1.6 + Math.random() * 1.4;
    }
    const kick = Math.exp(-(s.time - s.kickAt) * 7);
    const burstAge = (now - heroSignal.burstAt) / 1000;
    const burst = burstAge >= 0 && burstAge < 2 ? Math.exp(-burstAge * 3.2) : 0;
    s.charge = damp(s.charge, heroSignal.charge, 6, dt);

    // Head + lag chain (each link chases the one before it: the whip).
    const c0 = chain[0];
    const prevRx = c0[2];
    const prevRy = c0[3];
    c0[0] = damp(c0[0], s.px * 0.04 * W, T.headLambda, dt);
    c0[1] = damp(c0[1], s.py * 0.03 * W, T.headLambda, dt);
    c0[2] = damp(c0[2], -s.py * 0.34, T.headLambda, dt);
    c0[3] = damp(c0[3], s.px * 0.52, T.headLambda, dt);
    for (let i = 1; i < LINKS; i++) {
      const a = chain[i];
      const b = chain[i - 1];
      for (let k = 0; k < 4; k++) a[k] = damp(a[k], b[k], T.linkLambda, dt);
    }

    // Speed: rest flow + beat + pointer velocity + CTA charge/burst.
    const vel = Math.hypot(c0[2] - prevRx, c0[3] - prevRy) / Math.max(dt, 1e-3);
    const want = T.baseSpeed + kick * 10 + Math.min(vel * 14, 16) + s.charge * 7 + burst * 34;
    s.speed = damp(s.speed, want, want > s.speed ? 10 : 2.2, dt);
    s.spread = damp(s.spread, 1 + Math.min(vel * 0.9, 0.55) + s.charge * 0.18 + burst * 0.7, 5, dt);
    s.flow += dt * s.speed;

    if (s.ready) s.unfurl = Math.min(1, s.unfurl + dt / 1.5);
    const u = 1 - Math.pow(1 - s.unfurl, 4);

    const h = head.current;
    if (h) {
      h.position.set(L.x + c0[0], L.y + c0[1], 0);
      h.rotation.set(c0[2], c0[3], 0);
      h.scale.setScalar(W * (1 + kick * 0.014 + burst * 0.05 + s.charge * 0.01));
    }

    const yAmp = L.portrait ? 1.9 : 0.78;
    const spin = s.time * T.spin;
    for (let i = 0; i < count; i++) {
      const t = (((i + s.flow) % count) + count) % count / count;
      const tt = t * u * s.spread;
      const f = t * (LINKS - 1);
      const i0 = Math.floor(f);
      const fr = f - i0;
      const A = chain[i0];
      const B = chain[Math.min(i0 + 1, LINKS - 1)];
      const ang = 0.7 + tt * T.turns * Math.PI * 2 + spin;
      const r = tt * T.radius * W;
      const e = echoes.items[i];
      e.position.set(
        L.x + A[0] + (B[0] - A[0]) * fr + Math.cos(ang) * r,
        L.y + A[1] + (B[1] - A[1]) * fr + Math.sin(ang) * r * yAmp,
        -tt * T.depth * W,
      );
      e.rotation.set(A[2] + (B[2] - A[2]) * fr, A[3] + (B[3] - A[3]) * fr, tt * T.twist + Math.sin(s.time * 0.8) * 0.06 * tt);
      e.scale.setScalar(W * (1 + T.grow * tt));
      e.renderOrder = -Math.round(t * 1000);
      const m = e.material as LineMaterial;
      m.color.copy(ramp[Math.min(RAMP - 1, Math.round(smooth(0, 0.9, t) * (RAMP - 1)))]);
      m.opacity = smooth(0.02, 0.14, t) * Math.pow(1 - t, 1.25) * u * (0.95 + kick * 0.3);
      m.linewidth = (compact ? 1.6 : 2.1) * (1 - t * 0.55) * (1 + burst * 0.6);
    }

    if (bloom.current) bloom.current.intensity = 0.85 + kick * 0.5 + burst * 1.4 + s.charge * 0.25;
    const ab = aberration.current;
    if (ab) {
      const o = 0.0006 + kick * 0.0016 + burst * 0.006;
      ab.offset.set(o, o * 0.6);
    }

    if (!s.ready && ++s.frames > 2) {
      s.ready = true;
      onReady();
    }
  });

  return (
    <>
      <group ref={head}>
        <mesh geometry={mesh} material={chrome} />
      </group>
      <primitive object={echoes.group} />
    </>
  );
}
