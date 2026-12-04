import { cn } from "@/lib/cn";

/** Deterministic loading shapes (part of the static shell: no time, no randomness). */
export function Bone({ className }: { className?: string }) {
  return <span className={cn("block animate-pulse rounded-[10px] bg-white/[0.05]", className)} />;
}

export function BattleSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-3 md:px-6 md:pt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_392px] lg:gap-8">
      <div>
        <Bone className="h-10 w-24" />
        <div className="mt-4 flex items-center gap-3">
          <Bone className="h-11 w-11 rounded-full" />
          <div className="flex-1 space-y-2">
            <Bone className="h-4 w-36" />
            <Bone className="h-3 w-24" />
          </div>
        </div>
        <Bone className="mt-5 h-14 w-full" />
        <Bone className="mt-5 h-12 w-4/5" />
        <Bone className="mt-5 h-[240px] w-full rounded-card md:h-[320px]" />
        <Bone className="mt-6 h-14 w-full rounded-[16px]" />
      </div>
      <div className="hidden lg:block">
        <Bone className="h-[260px] w-full rounded-card" />
      </div>
    </div>
  );
}

export function ReelSkeleton() {
  return (
    <div className="mx-auto flex h-[calc(100dvh-var(--top-h)-var(--tab-h))] w-full max-w-[560px] flex-col gap-4 px-4 pt-16 pb-4">
      <div className="flex items-center gap-3">
        <Bone className="h-11 w-11 rounded-full" />
        <Bone className="h-4 w-36" />
      </div>
      <Bone className="h-12 w-full" />
      <Bone className="h-10 w-3/4" />
      <Bone className="min-h-0 flex-1 rounded-card" />
      <Bone className="h-12 w-full rounded-[14px]" />
      <Bone className="h-16 w-full rounded-[18px]" />
    </div>
  );
}

/** /ranks and /k/* list placeholder. */
export function ListSkeleton({ rows = 8, title = true }: { rows?: number; title?: boolean }) {
  return (
    <div className="mx-auto w-full max-w-[760px] px-5 pt-4 md:px-10 md:pt-10">
      {title && (
        <div className="mt-1 flex items-end justify-between gap-4">
          <Bone className="h-[clamp(36px,11vw,70px)] w-1/2" />
          <Bone className="h-10 w-36 rounded-full" />
        </div>
      )}
      <Bone className="mt-7 h-7 w-full rounded-full" />
      <div className="mt-3">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 border-b border-line py-3.5">
            <Bone className="h-5 w-9" />
            <Bone className="h-10 w-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Bone className="h-4 w-32" />
              <Bone className="h-3 w-24" />
            </div>
            <Bone className="h-6 w-14" />
          </div>
        ))}
      </div>
    </div>
  );
}
