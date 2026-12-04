import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  unpackMint,
} from "@solana/spl-token";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { z } from "zod";
import { isDevnet } from "@/lib/server/env";
import { claimFaucetWindow } from "@/lib/server/faucet";
import { clientIp, describeError, HttpError, NO_STORE, parseBody, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { faucetKeypair, parsePubkey, sendIxs, solanaConnection, usdcMint } from "@/lib/server/solana";

const USDC_AMOUNT = 1_000;
const SOL_TOPUP = 0.02;
const SOL_MIN = 0.01;
/** Faucet must keep enough for the top-up, an ATA's rent and fees. */
const FAUCET_MIN_LAMPORTS = Math.round((SOL_TOPUP + 0.01) * LAMPORTS_PER_SOL);

const Body = z.object({ wallet: z.string().trim().min(32).max(44) });

/** POST /api/faucet {wallet} -> {signature, usdc, sol}. Devnet only: 1,000 tUSDC (+0.02 SOL if < 0.01). */
export const POST = route("faucet", async (req: Request) => {
  if (!isDevnet()) throw new HttpError(403, "faucet is devnet only");
  const { wallet } = await parseBody(req, Body, 1024);
  const owner = parsePubkey(wallet);
  if (!owner || !PublicKey.isOnCurve(owner.toBytes())) throw new HttpError(400, "wallet: not a wallet address");

  enforceRateLimit(`faucet:${clientIp(req)}`, 5, 10 * 60_000, 1, "faucet limit reached, try later");

  // Resolve config before taking the wallet's window, so a misconfigured server costs nothing.
  const conn = solanaConnection();
  const faucet = faucetKeypair();
  const mint = usdcMint();

  const claim = await claimFaucetWindow(owner.toBase58());
  try {
    const [mintInfo, ownerInfo, faucetInfo] = await conn.getMultipleAccountsInfo([mint, owner, faucet.publicKey]);
    if (!mintInfo) throw new HttpError(503, "tUSDC mint not found on this cluster");
    const tokenProgram = mintInfo.owner;
    if (!tokenProgram.equals(TOKEN_PROGRAM_ID) && !tokenProgram.equals(TOKEN_2022_PROGRAM_ID)) {
      throw new HttpError(503, "NEXT_PUBLIC_USDC_MINT is not a token mint");
    }
    const mintData = unpackMint(mint, mintInfo, tokenProgram);
    if (!mintData.mintAuthority?.equals(faucet.publicKey)) {
      throw new HttpError(503, "faucet key is not the tUSDC mint authority");
    }

    const sendSol = (ownerInfo?.lamports ?? 0) < SOL_MIN * LAMPORTS_PER_SOL;
    if ((faucetInfo?.lamports ?? 0) < (sendSol ? FAUCET_MIN_LAMPORTS : 0.01 * LAMPORTS_PER_SOL)) {
      throw new HttpError(503, "faucet is dry");
    }

    const ata = getAssociatedTokenAddressSync(mint, owner, false, tokenProgram);
    const ixs: TransactionInstruction[] = [
      createAssociatedTokenAccountIdempotentInstruction(faucet.publicKey, ata, owner, mint, tokenProgram),
      createMintToInstruction(mint, ata, faucet.publicKey, BigInt(USDC_AMOUNT) * BigInt(10) ** BigInt(mintData.decimals), [], tokenProgram),
    ];
    if (sendSol) {
      ixs.push(SystemProgram.transfer({ fromPubkey: faucet.publicKey, toPubkey: owner, lamports: Math.round(SOL_TOPUP * LAMPORTS_PER_SOL) }));
    }

    const signature = await sendIxs(conn, ixs, faucet);
    return Response.json({ signature, usdc: USDC_AMOUNT, sol: sendSol ? SOL_TOPUP : 0 }, { headers: NO_STORE });
  } catch (e) {
    await claim.release();
    if (e instanceof HttpError) throw e;
    console.error(`[api/faucet] ${describeError(e)}`);
    throw new HttpError(502, "faucet transaction failed");
  }
});
