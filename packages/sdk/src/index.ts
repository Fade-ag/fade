// @fade/sdk: browser-safe client for the FADE program. Source-only ESM; the web app transpiles it.
// Builders return instructions; send them with sendAndConfirmIxs or your wallet.

export {
  FADE_PROGRAM_ID,
  PYTH_RECEIVER_PROGRAM_ID,
  PYTH_PUSH_ORACLE_PROGRAM_ID,
  USDC_DECIMALS,
  MAINNET_USDC_MINT,
  MAINNET_GENESIS_HASH,
  ENV_USDC_MINT,
  SOLANA_CLUSTER,
  FEEDS,
  ASSETS,
  DURATIONS,
  BET_CLOSE_FRACTION,
  DEFAULT_FEE_BPS,
  SLUG_REGEX,
  MIN_BATTLE_DURATION_SECS,
  MAX_BATTLE_DURATION_SECS,
  MAX_TOTAL_FEE_BPS,
  feedForId,
  explorerTxUrl,
  explorerAddressUrl,
} from "./constants";
export type { Asset, Feed, DurationLabel, Cluster } from "./constants";

export { SIDE_CODE, DIRECTION_CODE, STATUS_CODE } from "./types";
export type {
  Side,
  Direction,
  BattleStatus,
  VoidReason,
  BattleAccount,
  PositionAccount,
  ConfigAccount,
} from "./types";

export { IDL, coder, FADE_ERRORS } from "./coder";
export type { Fade } from "./coder";

export { configPda, battlePda, vaultPda, positionPda, programDataPda, sponsoredPriceFeedPda } from "./pda";

export {
  fetchConfig,
  fetchBattle,
  fetchAllBattles,
  fetchPosition,
  fetchPositionsForBattle,
  fetchPositionsForUser,
  decodeConfig,
  decodeBattle,
  decodePosition,
  resolveBattleAddress,
} from "./accounts";

export {
  battleFeeBps,
  computeRake,
  splitRake,
  settlementFor,
  winnerPayout,
  multipliers,
  projectedPayout,
  finalPayout,
  toBaseUnits,
  fromBaseUnits,
  formatUsd,
  priceToNumber,
  toPythPrice,
} from "./math";

export {
  buildCreateBattleIxs,
  buildPlaceBetIxs,
  buildClaimPayoutIxs,
  buildClaimKolFeesIxs,
  buildSetKolWalletIx,
  buildVoidBattleIx,
  buildSettleBattleIx,
  buildInitializeConfigIx,
  buildUpdateConfigIx,
  generateSlug,
  usdcAta,
  resolveUsdcMint,
  getChainTime,
} from "./instructions";
export type { CreateBattleArgs, UpdateConfigFields } from "./instructions";

export { sendAndConfirmIxs, sendSignedAndConfirm, parseFadeError, TxFailedError } from "./tx";
export type { TxSigner, SignTransactionFn, SendOptions } from "./tx";

export {
  ROLLING_ASSETS,
  ROLLING_LOCK_SECS,
  ROLLING_TEST_MAX_SECS,
  ROLLING_MAX_PRICE_AGE_SECS,
  rollingWindow,
  rollingTarget,
  rollingTitle,
  isRollingTest,
  etClock,
} from "./rolling";
export type { RollingAsset } from "./rolling";

export { KOL_CALLS, kolTarget, fmtTarget, kolWhen, kolCallText } from "./kol-calls";
export type { KolCall } from "./kol-calls";

export { settleBattle, decodePriceUpdateV2, KeeperError } from "./keeper";
export type { SettleBattleOptions, SettleBattleResult, SettleMode, PriceUpdateV2, KeeperErrorCode } from "./keeper";
