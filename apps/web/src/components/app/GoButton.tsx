"use client";

import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { EchoButton } from "@/components/ui/EchoButton";
import { play } from "@/lib/hooks/sound";

/** EchoButton that navigates (for CTAs that must keep the echo gesture). */
export function GoButton({ href, ...rest }: { href: string } & Omit<ComponentProps<typeof EchoButton>, "onClick">) {
  const router = useRouter();
  return (
    <EchoButton
      {...rest}
      onPointerEnter={() => router.prefetch(href)}
      onClick={() => {
        play("swipe");
        router.push(href);
      }}
    />
  );
}
