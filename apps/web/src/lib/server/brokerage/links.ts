import { dbFailed, portfolioDb } from "@/lib/portfolio/server/auth";
import { describeError, HttpError } from "@/lib/server/http";
import { openSecret, sealSecret } from "./crypto";

/**
 * brokerage_links: Privy user -> SnapTrade user + sealed secret. Service role only (RLS on,
 * no policies). The secret is decrypted in memory per request and never returned or logged.
 */

export interface BrokerageLink {
  snaptradeUserId: string;
  userSecret: string;
}

export async function getLink(privyUserId: string): Promise<BrokerageLink | null> {
  const { data, error } = await portfolioDb()
    .from("brokerage_links")
    .select("snaptrade_user_id, secret_enc")
    .eq("privy_user_id", privyUserId)
    .maybeSingle();
  if (error) throw dbFailed("brokerage link read", error);
  if (!data) return null;
  try {
    return { snaptradeUserId: String(data.snaptrade_user_id), userSecret: openSecret(String(data.secret_enc), privyUserId) };
  } catch (e) {
    console.error(`[brokerage] secret unreadable: ${describeError(e)}`);
    throw new HttpError(500, "brokerage link unreadable");
  }
}

/** false = a row already exists for this user (lost a race). */
export async function insertLink(privyUserId: string, link: BrokerageLink): Promise<boolean> {
  const { error } = await portfolioDb()
    .from("brokerage_links")
    .insert({
      privy_user_id: privyUserId,
      snaptrade_user_id: link.snaptradeUserId,
      secret_enc: sealSecret(link.userSecret, privyUserId),
    });
  if (!error) return true;
  if (error.code === "23505") return false;
  throw dbFailed("brokerage link write", error);
}

export async function deleteLink(privyUserId: string): Promise<void> {
  const { error } = await portfolioDb().from("brokerage_links").delete().eq("privy_user_id", privyUserId);
  if (error) throw dbFailed("brokerage link delete", error);
}
