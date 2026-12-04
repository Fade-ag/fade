use anchor_lang::prelude::*;

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";
#[constant]
pub const BATTLE_SEED: &[u8] = b"battle";
#[constant]
pub const VAULT_SEED: &[u8] = b"vault";
#[constant]
pub const POSITION_SEED: &[u8] = b"position";

/// Protocol + KOL fee may never exceed 10% of the pot.
#[constant]
pub const MAX_TOTAL_FEE_BPS: u16 = 1_000;
pub const BPS_DENOMINATOR: u128 = 10_000;

/// USDC (and the devnet tUSDC stand-in) use 6 decimals.
pub const USDC_DECIMALS: u8 = 6;

pub const SLUG_MIN_LEN: usize = 4;
pub const SLUG_MAX_LEN: usize = 16;

pub const MIN_BATTLE_DURATION_SECS: i64 = 60;
pub const MAX_BATTLE_DURATION_SECS: i64 = 7 * 24 * 60 * 60;
pub const MIN_TARGET_EXPO: i32 = -12;
pub const MAX_TARGET_EXPO: i32 = 0;

// Battle.direction
pub const DIRECTION_ABOVE: u8 = 0;
pub const DIRECTION_BELOW: u8 = 1;

// place_bet side
pub const SIDE_RIDE: u8 = 1;
pub const SIDE_FADE: u8 = 2;

// Battle.status
pub const STATUS_OPEN: u8 = 0;
pub const STATUS_SETTLED: u8 = 1;
pub const STATUS_VOID: u8 = 2;

// Battle.outcome
pub const OUTCOME_NONE: u8 = 0;
pub const OUTCOME_RIDE: u8 = 1;
pub const OUTCOME_FADE: u8 = 2;

// BattleVoided.reason
/// Expired with an empty RIDE or FADE pool.
pub const VOID_REASON_ONE_SIDED: u8 = 0;
/// Nobody settled within `void_grace_secs` after expiry.
pub const VOID_REASON_GRACE_EXPIRED: u8 = 1;
/// The settlement price equalled the target exactly.
pub const VOID_REASON_TIE: u8 = 2;
