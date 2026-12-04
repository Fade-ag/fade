// Prints the solana-test-validator flags that clone, from devnet, the accounts a Hermes price update
// needs to post and verify locally: the Pyth receiver config, the Wormhole guardian sets, the
// receiver's 256 fee treasuries, plus the sponsored BTC/SOL feed accounts. Used by scripts/localnet.sh.
import { PublicKey } from "@solana/web3.js";
import { FEEDS, PYTH_RECEIVER_PROGRAM_ID, sponsoredPriceFeedPda } from "../packages/sdk/src/index";

/** Wormhole core bridge the Pyth receiver verifies VAAs against (devnet + mainnet). */
const WORMHOLE_PROGRAM_ID = new PublicKey("HDwcJBJXjL9FpJ7UBsYBtaDjsBUhuLCUYoz3zr8SWWaQ");
/** Guardian sets that exist on devnet (Hermes VAAs reference one of these). */
const GUARDIAN_SET_INDEXES = [0, 1];

const pda = (seeds: Buffer[], program: PublicKey) => PublicKey.findProgramAddressSync(seeds, program)[0].toBase58();
const u32be = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

const flags: string[] = ["--clone", pda([Buffer.from("config")], PYTH_RECEIVER_PROGRAM_ID)];
for (const i of GUARDIAN_SET_INDEXES) flags.push("--clone", pda([Buffer.from("GuardianSet"), u32be(i)], WORMHOLE_PROGRAM_ID));
for (let i = 0; i < 256; i++) flags.push("--clone", pda([Buffer.from("treasury"), Buffer.from([i])], PYTH_RECEIVER_PROGRAM_ID));
// Snapshots only (nothing pushes on localnet): the web's onchain price fallback reads them; they never settle a battle.
for (const asset of ["BTC", "SOL"] as const) flags.push("--maybe-clone", sponsoredPriceFeedPda(FEEDS[asset].feedId, 0).toBase58());
console.log(flags.join(" "));
