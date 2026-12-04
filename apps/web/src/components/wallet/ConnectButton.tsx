"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { EchoButton } from "@/components/ui/EchoButton";
import { Num } from "@/components/ui/Num";
import { IconCopy, IconExternal, IconX } from "@/components/app/Icons";
import { cn, echoColor } from "@/lib/cn";
import { shortAddr } from "@/lib/format";
import { useFaucet } from "@/lib/hooks/useFaucet";
import { play } from "@/lib/hooks/sound";
import { toast } from "@/lib/hooks/useToast";
import { explorerAddress } from "@/lib/wallet/config";
import { useFadeWallet } from "@/lib/wallet/context";

/** Deterministic lime→crimson chip for an address. */
export function AddressDot({ address, size = 18 }: { address: string; size?: number }) {
  let h = 0;
  for (let i = 0; i < address.length; i++) h = (h * 31 + address.charCodeAt(i)) >>> 0;
  const t = (h % 1000) / 1000;
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full"
      style={{
        width: size,
        height: size,
        background: `conic-gradient(from ${Math.round(t * 360)}deg, ${echoColor(t)}, ${echoColor(1 - t)}, ${echoColor(t)})`,
        boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.25)",
      }}
    />
  );
}

/** CONNECT when signed out; address chip + account menu when signed in. */
export function ConnectButton({ className }: { className?: string }) {
  const w = useFadeWallet();
  const [menu, setMenu] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setMenu(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  if (!w.enabled) {
    return (
      <EchoButton tone="chrome" size="sm" disabled className={className} title="Wallet not configured">
        CONNECT
      </EchoButton>
    );
  }

  if (!w.authenticated) {
    return (
      <EchoButton tone="chrome" size="sm" onClick={w.login} className={className} aria-busy={!w.ready}>
        CONNECT
      </EchoButton>
    );
  }

  // Signed in while the embedded wallet is still being created: same chip + menu (LOG OUT stays reachable).
  return (
    <div ref={root} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => {
          play(menu ? "click" : "whoosh");
          setMenu((m) => !m);
        }}
        aria-expanded={menu}
        aria-haspopup="menu"
        className={cn(
          "glass inline-flex h-9 items-center gap-2 rounded-full transition-[filter] hover:brightness-125",
          w.address ? "pr-3.5 pl-1.5" : "px-3.5",
        )}
      >
        {w.address ? (
          <>
            <AddressDot address={w.address} size={24} />
            <span className="num text-[12px] text-fg">{shortAddr(w.address)}</span>
          </>
        ) : (
          <>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ride" />
            <span className="type-label">WALLET</span>
          </>
        )}
      </button>
      <AnimatePresence>{menu && <AccountMenu onClose={() => setMenu(false)} />}</AnimatePresence>
    </div>
  );
}

function AccountMenu({ onClose }: { onClose: () => void }) {
  const w = useFadeWallet();
  const faucet = useFaucet();
  const address = w.address ?? "";

  return (
    <motion.div
      role="menu"
      initial={{ opacity: 0, y: -6, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.98 }}
      transition={{ type: "spring", stiffness: 560, damping: 36 }}
      style={{ transformOrigin: "top right" }}
      className="absolute top-[calc(100%+8px)] right-0 z-50 w-[288px] overflow-hidden rounded-[20px] border border-line-2 bg-ink-1/95 shadow-[0_30px_70px_-20px_rgb(0_0_0/0.9)] backdrop-blur-xl"
    >
      {address ? (
        <>
          <div className="flex items-center gap-3 border-b border-line p-4">
            <AddressDot address={address} size={34} />
            <div className="min-w-0 flex-1">
              <div className="num truncate text-[13px] text-fg">{shortAddr(address, 6)}</div>
              <div className="type-label mt-1.5 text-[10px]">{w.walletName ?? "WALLET"} · DEVNET</div>
            </div>
            <button
              type="button"
              aria-label="Copy address"
              onClick={() => {
                void navigator.clipboard?.writeText(address);
                play("pop");
                toast("ADDRESS COPIED");
              }}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-mute hover:bg-white/5 hover:text-fg"
            >
              <IconCopy size={16} />
            </button>
            <a
              href={explorerAddress(address)}
              target="_blank"
              rel="noreferrer"
              aria-label="View on explorer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-mute hover:bg-white/5 hover:text-fg"
            >
              <IconExternal size={16} />
            </a>
          </div>

          <div className="grid grid-cols-2 border-b border-line">
            <div className="border-r border-line p-4">
              <div className="type-label text-[10px]">tUSDC</div>
              <Num value={w.usdcBalance ?? 0} format="usdCents" className="mt-2 block text-[18px] text-fg" />
            </div>
            <div className="p-4">
              <div className="type-label text-[10px]">SOL FOR FEES</div>
              <span
                className={cn(
                  "type-display mt-2 block text-[15px] leading-[22px]",
                  w.solBalance == null ? "text-dim" : w.solBalance >= 0.005 ? "text-ride" : "text-fade",
                )}
              >
                {w.solBalance == null ? "—" : w.solBalance >= 0.005 ? "READY" : "LOW"}
              </span>
            </div>
          </div>
        </>
      ) : (
        <div className="type-label border-b border-line p-4 text-[10px]">SETTING UP YOUR WALLET…</div>
      )}

      <div className="flex flex-col gap-2 p-3">
        {address && (
          <EchoButton tone="gold" size="sm" className="w-full" onClick={() => void faucet.claim()} disabled={faucet.pending}>
            {faucet.pending ? "MINTING…" : "GET TEST USDC"}
          </EchoButton>
        )}
        {w.twitterHandle ? (
          <div className="flex h-9 items-center justify-center gap-2 text-mute">
            <IconX size={13} />
            <span className="num text-[12px] text-fg">@{w.twitterHandle}</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              play("click");
              onClose();
              w.linkTwitter();
            }}
            className="type-label flex h-9 items-center justify-center gap-2 rounded-[12px] hover:bg-white/5 hover:text-fg"
          >
            <IconX size={12} /> LINK X
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            play("click");
            onClose();
            void w.logout();
          }}
          className="type-label h-9 rounded-[12px] hover:bg-white/5 hover:text-fade"
        >
          LOG OUT
        </button>
      </div>
    </motion.div>
  );
}
