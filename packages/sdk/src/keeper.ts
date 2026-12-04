// Keeper: settle or void an expired battle. Server/script use (needs a Keypair).
import type { Connection, Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { PYTH_RECEIVER_PROGRAM_ID } from "./constants";
import { fetchBattle, fetchConfig } from "./accounts";
import { buildSettleBattleIx, buildVoidBattleIx, getChainTime } from "./instructions";
import { sponsoredPriceFeedPda } from "./pda";
import { bytesToHex, view } from "./bytes";
import { parseFadeError, sendAndConfirmIxs, sendSignedAndConfirm } from "./tx";

export type SettleMode = "void" | "sponsored" | "hermes";

export interface SettleBattleOptions {
  connection: Connection;
  payer: Keypair;
  slug: string;
  /** Hermes fallback (historical update at expiry). Hermes needs a Pyth API key (Bearer). */
  hermes?: { endpoint: string; apiKey: string };
  /** Poll interval while waiting for the sponsored feed to pass expiry. Default 3000 ms. */
  pollMs?: number;
  /** Priority fee (micro-lamports per CU) for keeper transactions. */
  computeUnitPrice?: number;
  log?: (msg: string) => void;
}

export interface SettleBattleResult {
  mode: SettleMode;
  signatures: string[];
  /** PriceUpdateV2 account used (sponsored / hermes). */
  priceUpdate?: string;
  publishTime?: number;
  /** publish_time of the previous Pyth update for the feed (unique mode requires it < expiry). */
  prevPublishTime?: number;
  price?: bigint;
}

export type KeeperErrorCode =
  | "NOT_FOUND"
  | "NOT_OPEN"
  | "NOT_EXPIRED"
  | "NO_CONFIG"
  | "NO_PRICE"
  | "HERMES"
  | "RECEIVER_IMPORT";

export class KeeperError extends Error {
  constructor(
    readonly code: KeeperErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "KeeperError";
  }
}

export interface PriceUpdateV2 {
  verification: "full" | "partial";
  feedId: string;
  price: bigint;
  conf: bigint;
  expo: number;
  publishTime: number;
  prevPublishTime: number;
  postedSlot: bigint;
}

/** Manual PriceUpdateV2 decode (8 disc + 32 write_authority + VerificationLevel + PriceFeedMessage + posted_slot). */
export function decodePriceUpdateV2(data: Uint8Array): PriceUpdateV2 | null {
  if (data.length < 8 + 32 + 1 + 84 + 8) return null;
  const v = view(data);
  let o = 8 + 32;
  const tag = data[o];
  o += tag === 0 ? 2 : 1; // Partial { num_signatures: u8 } | Full
  const feedId = bytesToHex(data.subarray(o, o + 32));
  o += 32;
  const price = v.getBigInt64(o, true);
  const conf = v.getBigUint64(o + 8, true);
  const expo = v.getInt32(o + 16, true);
  const publishTime = Number(v.getBigInt64(o + 20, true));
  const prevPublishTime = Number(v.getBigInt64(o + 28, true));
  o += 20 + 16 + 16; // publish/prev times + ema_price + ema_conf
  const postedSlot = v.getBigUint64(o, true);
  return {
    verification: tag === 1 ? "full" : "partial",
    feedId,
    price,
    conf,
    expo,
    publishTime,
    prevPublishTime,
    postedSlot,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wallNow = () => Math.floor(Date.now() / 1000);

/**
 * Window, grace and price rule are the battle's own copies (set at create), as in the program.
 * 1. One-sided, or past expiry + void grace -> void_battle.
 * 2. Sponsored PriceUpdateV2 (shard 0) once its publish_time lands in [expiry, expiry + window].
 *    With battle.uniquePrice it must also be the first update at or after expiry
 *    (prevPublishTime < expiry), which a sponsored push rarely is; with a Hermes key the
 *    keeper then skips waiting for the sponsored feed.
 * 3. Else the Hermes update at expiry (Hermes returns the first update with publish_time >= expiry,
 *    which meets the unique rule), posted fully verified via the receiver SDK
 *    (update accounts closed afterwards), then settle_battle.
 */
export async function settleBattle(opts: SettleBattleOptions): Promise<SettleBattleResult> {
  const { connection, payer, slug } = opts;
  const log = opts.log ?? (() => undefined);
  const send = { computeUnitPrice: opts.computeUnitPrice };

  const [battle, config, now] = await Promise.all([
    fetchBattle(connection, slug),
    fetchConfig(connection),
    getChainTime(connection),
  ]);
  if (!battle) throw new KeeperError("NOT_FOUND", `battle ${slug} not found`);
  if (!config) throw new KeeperError("NO_CONFIG", "FADE config not initialized");
  if (battle.status !== "open") throw new KeeperError("NOT_OPEN", `battle ${slug} is already ${battle.status}`);
  if (now < battle.expiryTs) {
    throw new KeeperError("NOT_EXPIRED", `battle ${slug} expires in ${battle.expiryTs - now}s (cluster clock)`);
  }

  const zero = BigInt(0);
  if (battle.ridePool === zero || battle.fadePool === zero || now >= battle.expiryTs + battle.voidGraceSecs) {
    log(`voiding ${slug} (${battle.ridePool === zero || battle.fadePool === zero ? "one-sided" : "grace expired"})`);
    const sig = await sendAndConfirmIxs(connection, [buildVoidBattleIx({ slug })], payer, send);
    return { mode: "void", signatures: [sig] };
  }

  const expiry = battle.expiryTs;
  const windowEnd = expiry + battle.settleWindowSecs;
  const unique = battle.uniquePrice;
  const hasHermes = !!opts.hermes?.apiKey;
  /** The program's acceptance rule (settle.rs). */
  const accepted = (publishTime: number, prevPublishTime: number) =>
    publishTime >= expiry && publishTime <= windowEnd && (!unique || prevPublishTime < expiry);
  const settleIx = (priceUpdate: PublicKey) =>
    buildSettleBattleIx({ slug, priceUpdate, treasury: config.treasury, usdcMint: config.usdcMint });

  // 2. Sponsored feed account.
  const sponsored = sponsoredPriceFeedPda(battle.feedId, 0);
  for (;;) {
    const info = await connection.getAccountInfo(sponsored, "confirmed");
    const pu = info && info.owner.equals(PYTH_RECEIVER_PROGRAM_ID) ? decodePriceUpdateV2(info.data) : null;
    if (!pu || pu.feedId !== battle.feedId || pu.verification !== "full") {
      log(`no usable sponsored account ${sponsored.toBase58()}`);
      break;
    }
    if (pu.publishTime > windowEnd) {
      log(`sponsored publish_time ${pu.publishTime} is past the window end ${windowEnd}`);
      break;
    }
    if (pu.publishTime >= expiry) {
      if (!accepted(pu.publishTime, pu.prevPublishTime)) {
        log(
          `sponsored update (publish_time ${pu.publishTime}, prev ${pu.prevPublishTime}) is not the first at or after expiry ${expiry}`,
        );
        break;
      }
      try {
        const sig = await sendAndConfirmIxs(connection, [settleIx(sponsored)], payer, send);
        return {
          mode: "sponsored",
          signatures: [sig],
          priceUpdate: sponsored.toBase58(),
          publishTime: pu.publishTime,
          prevPublishTime: pu.prevPublishTime,
          price: pu.price,
        };
      } catch (e) {
        const fe = parseFadeError(e);
        if (fe?.name === "BattleNotOpen") throw new KeeperError("NOT_OPEN", `battle ${slug} was settled concurrently`);
        if (fe?.name !== "PriceAfterWindow" && fe?.name !== "PriceNotFirstAfterExpiry") throw e;
        log("sponsored account moved on before the settle landed");
        break;
      }
    }
    // Still before expiry. Unique mode with Hermes: the next sponsored push will almost never be
    // the first update after expiry, so go to Hermes now instead of waiting for it.
    if (unique && hasHermes) break;
    // Otherwise wait for the next push unless the feed is stale or the window has passed.
    if (wallNow() - pu.publishTime > 600) {
      log(`sponsored feed is stale (last publish ${wallNow() - pu.publishTime}s ago)`);
      break;
    }
    if (wallNow() > windowEnd + 60) break;
    await sleep(opts.pollMs ?? 3_000);
  }

  // 3. Hermes: GET /v2/updates/price/{expiry} returns the first update with publish_time >= expiry.
  if (!opts.hermes?.apiKey) {
    const rule = unique
      ? `as the first update at or after expiry ${expiry} (unique price mode)`
      : `with publish_time in [${expiry}, ${windowEnd}]`;
    throw new KeeperError(
      "NO_PRICE",
      `no sponsored price for ${battle.asset ?? battle.feedId} ${rule} and no Hermes API key; ` +
        `the battle becomes voidable at ${expiry + battle.voidGraceSecs}`,
    );
  }
  const base = opts.hermes.endpoint.replace(/\/+$/, "");
  const url = `${base}/v2/updates/price/${expiry}?ids[]=${battle.feedId}&encoding=base64&parsed=true`;
  let res: Response | undefined;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, { headers: { Authorization: `Bearer ${opts.hermes.apiKey}` } });
    // 404 right after expiry: Hermes has not seen the first update at or after expiry yet.
    if (res.status !== 404 || attempt >= 4) break;
    await sleep(2_000);
  }
  if (!res.ok) throw new KeeperError("HERMES", `Hermes ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as {
    binary: { encoding: string; data: string[] };
    parsed?: {
      id: string;
      price: { price: string; expo: number; publish_time: number };
      metadata?: { prev_publish_time?: number; slot?: number };
    }[];
  };
  const parsed = body.parsed?.find((p) => `0x${p.id.replace(/^0x/, "").toLowerCase()}` === battle.feedId);
  const publishTime = parsed?.price.publish_time;
  const prevPublishTime = parsed?.metadata?.prev_publish_time;
  if (publishTime !== undefined && (publishTime < expiry || publishTime > windowEnd)) {
    throw new KeeperError("HERMES", `Hermes update publish_time ${publishTime} is outside [${expiry}, ${windowEnd}]`);
  }
  if (unique && publishTime !== undefined && !(prevPublishTime !== undefined && prevPublishTime < expiry)) {
    throw new KeeperError(
      "HERMES",
      `Hermes update (publish_time ${publishTime}, prev ${prevPublishTime}) is not the first at or after expiry ${expiry}`,
    );
  }

  const { PythSolanaReceiver } = await loadReceiver();
  const signTx = async <T extends VersionedTransaction>(tx: T) => {
    tx.sign([payer]);
    return tx;
  };
  const wallet = {
    publicKey: payer.publicKey,
    payer,
    signTransaction: signTx,
    signAllTransactions: async <T extends VersionedTransaction>(txs: T[]) => Promise.all(txs.map(signTx)),
  };
  const receiver = new PythSolanaReceiver({ connection, wallet: wallet as never });
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await builder.addPostPriceUpdates(body.binary.data);
  let priceUpdate: PublicKey | undefined;
  await builder.addPriceConsumerInstructions(async (getPriceUpdateAccount: (feedId: string) => PublicKey) => {
    priceUpdate = getPriceUpdateAccount(battle.feedId);
    return [{ instruction: settleIx(priceUpdate), signers: [] }];
  });
  const txs = await builder.buildVersionedTransactions({
    computeUnitPriceMicroLamports: opts.computeUnitPrice ?? 0,
    tightComputeBudget: true,
  });
  const signatures: string[] = [];
  for (const { tx, signers } of txs) {
    tx.sign([payer, ...signers]);
    signatures.push(await sendSignedAndConfirm(connection, tx));
  }
  return {
    mode: "hermes",
    signatures,
    priceUpdate: priceUpdate?.toBase58(),
    publishTime,
    prevPublishTime,
    price: parsed ? BigInt(parsed.price.price) : undefined,
  };
}

type ReceiverModule = typeof import("@pythnetwork/pyth-solana-receiver");

async function loadReceiver(): Promise<ReceiverModule> {
  try {
    // Ignored by bundlers: the receiver pulls in Node-only deps (jito-ts, grpc) and is only needed here.
    const mod = (await import(
      /* webpackIgnore: true */ /* turbopackIgnore: true */ "@pythnetwork/pyth-solana-receiver"
    )) as ReceiverModule & { default?: ReceiverModule };
    return mod.PythSolanaReceiver ? mod : (mod.default as ReceiverModule);
  } catch (e) {
    throw new KeeperError(
      "RECEIVER_IMPORT",
      `@pythnetwork/pyth-solana-receiver failed to load (${(e as Error).message.split("\n")[0]}). ` +
        `Its dependency jito-ts pins @solana/web3.js ~1.77, which requires rpc-websockets/dist/lib/client; ` +
        `fix with root package.json "overrides": { "jito-ts": { "@solana/web3.js": "^1.99.0" } } and reinstall.`,
    );
  }
}
