import { BorshCoder, type Idl } from "@coral-xyz/anchor";
import IDL_JSON from "./idl/fade.json";

export type { Fade } from "./idl/fade";

/** Raw program IDL (snake_case names), synced from packages/contracts by scripts/sync-idl.sh. */
export const IDL = IDL_JSON as unknown as Idl;

/** Borsh coder over the raw IDL: instruction/account names and fields are snake_case. */
export const coder = new BorshCoder(IDL);

export type AccountName = "Battle" | "Config" | "Position";

export function accountDiscriminator(name: AccountName): Uint8Array {
  const acc = IDL_JSON.accounts.find((a) => a.name === name);
  if (!acc) throw new Error(`IDL has no account ${name}`);
  return Uint8Array.from(acc.discriminator);
}

/** Program errors from the IDL: code (6000+) -> {name, msg}. */
export const FADE_ERRORS: Record<number, { name: string; msg: string }> = Object.fromEntries(
  IDL_JSON.errors.map((e) => [e.code, { name: e.name, msg: e.msg }]),
);
