import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { requireEnv } from "./env";
import { HttpError } from "./errors";

/**
 * Privy identity tokens (no app secret needed): ES256 JWTs signed by Privy, verified against
 * the app's public JWKS. Claims: sub = Privy DID, aud = app id, iss = "privy.io",
 * linked_accounts = JSON string of lightweight linked accounts (twitter_oauth: username, name, pfp;
 * wallet: address, chain_type, wallet_client_type).
 */

export interface PrivyIdentity {
  /** Privy DID (`did:privy:…`). */
  userId: string;
  /** Linked X account. `username` is lowercase without @. */
  twitter?: { username: string; name: string | null; avatarUrl: string | null };
  /** Base58 addresses of every linked Solana wallet (embedded + external). */
  solanaWallets: string[];
}

let jwks: { appId: string; get: ReturnType<typeof createRemoteJWKSet> } | null = null;

function keySet(appId: string) {
  if (!jwks || jwks.appId !== appId) {
    jwks = {
      appId,
      get: createRemoteJWKSet(new URL(`https://auth.privy.io/api/v1/apps/${appId}/jwks.json`), {
        cacheMaxAge: 60 * 60 * 1000,
        cooldownDuration: 30_000,
        timeoutDuration: 5_000,
      }),
    };
  }
  return jwks.get;
}

/** Token from `Authorization: Bearer <token>` (header only, so cross-site requests can't ride a cookie). */
export function bearerToken(req: Request): string | null {
  const h = req.headers.get("authorization");
  const m = h?.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1]! : null;
}

interface LinkedAccountClaim {
  type?: string;
  username?: string | null;
  name?: string | null;
  pfp?: string | null;
  profile_picture_url?: string | null;
  address?: string;
  chain_type?: string;
}

/** Same expansion as @privy-io/node: `pfp` is shortened to save token size. */
function twitterAvatar(a: LinkedAccountClaim): string | null {
  const pfp = a.pfp ?? a.profile_picture_url ?? null;
  if (!pfp) return null;
  if (pfp.startsWith("default")) return `https://abs.twimg.com/sticky/default_profile_images/${pfp}`;
  if (!pfp.startsWith("https://")) return `https://pbs.twimg.com/profile_images/${pfp}`;
  return pfp;
}

/** Verifies a Privy identity token. 401 when invalid/expired, 503 when Privy's JWKS can't be reached. */
export async function verifyIdentityToken(token: string): Promise<PrivyIdentity> {
  const appId = requireEnv("NEXT_PUBLIC_PRIVY_APP_ID");
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, keySet(appId), {
      issuer: "privy.io",
      audience: appId,
      algorithms: ["ES256"],
    }));
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "ERR_JWKS_TIMEOUT" || e instanceof TypeError) throw new HttpError(503, "auth unavailable");
    if (code === "ERR_JWT_EXPIRED") throw new HttpError(401, "identity token expired");
    throw new HttpError(401, "invalid identity token");
  }

  const userId = payload.sub;
  if (!userId) throw new HttpError(401, "invalid identity token");

  let accounts: LinkedAccountClaim[] = [];
  const raw = payload["linked_accounts"];
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) accounts = parsed as LinkedAccountClaim[];
    } catch {
      throw new HttpError(401, "invalid identity token");
    }
  } else if (Array.isArray(raw)) {
    accounts = raw as LinkedAccountClaim[];
  }

  const tw = accounts.find((a) => a.type === "twitter_oauth" && typeof a.username === "string" && a.username);
  const username = tw?.username?.replace(/^@/, "").toLowerCase();
  const solanaWallets = [
    ...new Set(
      accounts
        .filter((a) => a.type === "wallet" && a.chain_type === "solana" && typeof a.address === "string")
        .map((a) => a.address!),
    ),
  ];

  return {
    userId,
    twitter: tw && username ? { username, name: tw.name ?? null, avatarUrl: twitterAvatar(tw) } : undefined,
    solanaWallets,
  };
}
