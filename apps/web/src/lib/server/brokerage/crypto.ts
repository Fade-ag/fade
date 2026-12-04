import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "@/lib/server/env";
import { HttpError } from "@/lib/server/errors";

/**
 * SnapTrade user secrets at rest: AES-256-GCM with BROKERAGE_ENC_KEY (base64, 32 bytes).
 * Sealed form: `v1:<iv>:<tag>:<ciphertext>` (base64url). The Privy user id is the AAD, so a
 * sealed secret only opens for the user it was written for.
 */

const VERSION = "v1";

/** The 32-byte key, or null when BROKERAGE_ENC_KEY is unset or not 32 bytes of base64. */
export function encKey(): Buffer | null {
  const raw = env("BROKERAGE_ENC_KEY");
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

function requireKey(): Buffer {
  const key = encKey();
  if (!key) throw new HttpError(503, "brokerage is not configured");
  return key;
}

export function sealSecret(secret: string, privyUserId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", requireKey(), iv);
  cipher.setAAD(Buffer.from(privyUserId, "utf8"));
  const ct = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(":");
}

/** Throws on a wrong key, a tampered value or another user's row. */
export function openSecret(sealed: string, privyUserId: string): string {
  const [v, iv, tag, ct] = sealed.split(":");
  if (v !== VERSION || !iv || !tag || !ct) throw new Error("sealed secret: bad format");
  const decipher = createDecipheriv("aes-256-gcm", requireKey(), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(privyUserId, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}
