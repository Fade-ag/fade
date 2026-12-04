import { buildSetKolWalletIx, parseFadeError } from "@fade/sdk";
import { z } from "zod";
import { clientIp, describeError, HttpError, NO_STORE, parseBody, route } from "@/lib/server/http";
import { bearerToken, verifyIdentityToken } from "@/lib/server/privy";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { adminKeypair, parsePubkey, rpcFailed, sendIxs, solanaConnection } from "@/lib/server/solana";
import { adminDb, dbError, loadBattles } from "@/lib/server/sync";

const Body = z.object({ wallet: z.string().trim().min(32).max(44) });
const CHUNK = 8; // set_kol_wallet ixs per transaction (fits the 1232-byte limit with room)
const MAX_ASSIGN = 40; // per call; calling again assigns the rest

/**
 * POST /api/kol/verify {wallet} + `Authorization: Bearer <Privy identity token>` -> {handle, assigned}.
 * The token's linked X account proves the handle; `wallet` must be one of its linked Solana wallets.
 * Calls set_kol_wallet (admin key) on every battle with that handle that has no KOL wallet yet.
 */
export const POST = route("kol/verify", async (req: Request) => {
  const token = bearerToken(req);
  if (!token) throw new HttpError(401, "sign in required");
  const { wallet } = await parseBody(req, Body, 1024);
  const walletPk = parsePubkey(wallet);
  if (!walletPk) throw new HttpError(400, "wallet: not a wallet address");
  enforceRateLimit(`kolv:ip:${clientIp(req)}`, 20, 10 * 60_000);

  const id = await verifyIdentityToken(token);
  enforceRateLimit(`kolv:user:${id.userId}`, 10, 10 * 60_000);
  if (!id.twitter) throw new HttpError(403, "link your X account first");
  const owner = walletPk.toBase58();
  if (!id.solanaWallets.includes(owner)) throw new HttpError(403, "wallet is not linked to this account");
  const handle = id.twitter.username;

  const db = adminDb();
  const kol = await db
    .from("kols")
    .upsert(
      { handle, name: id.twitter.name, avatar_url: id.twitter.avatarUrl, wallet: owner, verified_at: new Date().toISOString() },
      { onConflict: "handle" },
    );
  if (kol.error) throw dbError("upsert kol", kol.error);

  const { data: rows, error } = await db
    .from("battles")
    .select("slug")
    .eq("kol_handle", handle)
    .is("kol_wallet", null)
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw dbError("list battles", error);
  const slugs = (rows ?? []).map((r) => r.slug as string);
  if (!slugs.length) return Response.json({ handle, assigned: [] }, { headers: NO_STORE });

  // The chain decides: copy wallets that are already set onchain, assign the rest.
  const conn = solanaConnection();
  const chain = [...(await loadBattles(conn, slugs).catch(rpcFailed)).values()];
  await Promise.all(
    chain
      .filter((b) => b.kolWallet)
      .map((b) => db.from("battles").update({ kol_wallet: b.kolWallet!.toBase58() }).eq("slug", b.slug)),
  );
  const todo = chain.filter((b) => !b.kolWallet && !b.kolFeeClaimed).map((b) => b.slug).slice(0, MAX_ASSIGN);
  if (!todo.length) return Response.json({ handle, assigned: [] }, { headers: NO_STORE });

  const admin = adminKeypair();
  const assigned: string[] = [];
  const send = async (batch: string[]) => {
    const ixs = batch.map((slug) => buildSetKolWalletIx({ admin: admin.publicKey, slug, kolWallet: walletPk }));
    await sendIxs(conn, ixs, admin);
    assigned.push(...batch);
  };
  let failed = false;
  for (let i = 0; i < todo.length && !failed; i += CHUNK) {
    const batch = todo.slice(i, i + CHUNK);
    try {
      await send(batch);
    } catch (e) {
      if (parseFadeError(e)?.name !== "KolWalletAlreadySet") {
        console.error(`[api/kol/verify] set_kol_wallet failed: ${describeError(e)}`);
        failed = true;
      } else if (batch.length > 1) {
        // One of them was assigned meanwhile: send the others alone.
        for (const slug of batch) await send([slug]).catch(() => undefined);
      }
    }
  }
  if (assigned.length) {
    const up = await db.from("battles").update({ kol_wallet: owner }).in("slug", assigned);
    if (up.error) console.warn(`[api/kol/verify] battles update (next sync fixes it): ${describeError(up.error.message)}`);
  } else if (failed) {
    throw new HttpError(502, "could not assign the KOL wallet");
  }
  return Response.json({ handle, assigned }, { headers: NO_STORE });
});
