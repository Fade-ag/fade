import { PublicKey } from "@solana/web3.js";
import { BPF_LOADER_UPGRADEABLE_PROGRAM_ID, FADE_PROGRAM_ID, PYTH_PUSH_ORACLE_PROGRAM_ID } from "./constants";
import { hexToBytes } from "./bytes";

const utf8 = new TextEncoder();

export function configPda(programId: PublicKey = FADE_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([utf8.encode("config")], programId)[0];
}

export function battlePda(slug: string, programId: PublicKey = FADE_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([utf8.encode("battle"), utf8.encode(slug)], programId)[0];
}

export function vaultPda(battle: PublicKey, programId: PublicKey = FADE_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([utf8.encode("vault"), battle.toBytes()], programId)[0];
}

export function positionPda(battle: PublicKey, user: PublicKey, programId: PublicKey = FADE_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync(
    [utf8.encode("position"), battle.toBytes(), user.toBytes()],
    programId,
  )[0];
}

/** ProgramData account of an upgradeable program (initialize_config checks its upgrade authority). */
export function programDataPda(programId: PublicKey = FADE_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([programId.toBytes()], BPF_LOADER_UPGRADEABLE_PROGRAM_ID)[0];
}

/**
 * Pyth sponsored price feed account (PriceUpdateV2 owned by the receiver), same
 * derivation as the receiver SDK's getPriceFeedAccountForProgram: seeds
 * [u16 LE shard, feed id] under the push oracle program.
 */
export function sponsoredPriceFeedPda(feedIdHex: string, shard = 0): PublicKey {
  const shardBytes = new Uint8Array([shard & 0xff, (shard >> 8) & 0xff]);
  return PublicKey.findProgramAddressSync([shardBytes, hexToBytes(feedIdHex)], PYTH_PUSH_ORACLE_PROGRAM_ID)[0];
}
