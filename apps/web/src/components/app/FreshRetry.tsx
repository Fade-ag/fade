"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { isFresh } from "@/lib/hooks/fresh";

/** On a battle 404 right after DEPLOY BATTLE: the row may still be indexing, so re-check a few times. */
export function FreshRetry() {
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    const slug = /^\/b\/([^/]+)/.exec(path ?? "")?.[1];
    if (!slug || !isFresh(slug)) return;
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      router.refresh();
      if (n >= 6) window.clearInterval(id);
    }, 2500);
    return () => window.clearInterval(id);
  }, [path, router]);
  return null;
}
