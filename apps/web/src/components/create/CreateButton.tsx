"use client";

import { EchoButton } from "@/components/ui/EchoButton";
import { IconPlus } from "@/components/app/Icons";
import { useCreateSheet } from "./CreateContext";

export function CreateButton({ className, size = "sm", label = "CREATE" }: { className?: string; size?: "sm" | "md" | "lg"; label?: string }) {
  const { open } = useCreateSheet();
  return (
    <EchoButton tone="chrome" size={size} className={className} onClick={open} echoLabel={`+ ${label}`}>
      <IconPlus size={size === "sm" ? 14 : 16} strokeWidth={2.6} />
      {label}
    </EchoButton>
  );
}
