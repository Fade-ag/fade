use anchor_lang::prelude::*;

use crate::constants::SLUG_MAX_LEN;

/// Global protocol settings. PDA `["config"]`.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// Wallet whose USDC ATA receives protocol fees at settlement.
    pub treasury: Pubkey,
    pub usdc_mint: Pubkey,
    /// Fees, settle window, void grace and price rule (unique_price) are defaults
    /// for new battles. Each battle copies them at create, so update_config never
    /// changes the rules of an open battle.
    pub protocol_fee_bps: u16,
    pub kol_fee_bps: u16,
    /// Accepted Pyth publish_time range is [expiry_ts, expiry_ts + settle_window_secs].
    pub settle_window_secs: u32,
    /// Anyone may void an unsettled battle once now >= expiry_ts + void_grace_secs.
    pub void_grace_secs: u32,
    pub min_bet: u64,
    pub paused: bool,
    pub bump: u8,
    /// true: settle only with the first Pyth update at or after expiry
    /// (prev_publish_time < expiry_ts <= publish_time), as EVM `parsePriceFeedUpdatesUnique`.
    /// false: any update published in the window settles.
    pub unique_price: bool,
}

/// One KOL price call. PDA `["battle", slug]`.
///
/// Fixed-size fields come first so clients can memcmp-filter on them; the
/// variable-length slug is last.
#[account]
#[derive(InitSpace)]
pub struct Battle {
    pub creator: Pubkey,
    /// `Pubkey::default()` until the admin assigns a verified KOL wallet
    /// (`set_kol_wallet`). Creators cannot set it.
    pub kol_wallet: Pubkey,
    /// Pyth price feed id.
    pub feed_id: [u8; 32],
    pub target_price: i64,
    pub target_expo: i32,
    /// 0 = Above (RIDE wins if price > target), 1 = Below (RIDE wins if price < target).
    pub direction: u8,
    pub created_ts: i64,
    /// Bets are accepted while now < close_ts.
    pub close_ts: i64,
    pub expiry_ts: i64,
    pub ride_pool: u64,
    pub fade_pool: u64,
    pub ride_count: u32,
    pub fade_count: u32,
    /// 0 = Open, 1 = Settled, 2 = Void.
    pub status: u8,
    /// 0 = none, 1 = Ride, 2 = Fade.
    pub outcome: u8,
    pub settle_price: i64,
    pub settle_expo: i32,
    pub settle_publish_time: i64,
    /// Amount shared by the winning side (total pot minus rake).
    pub payout_pool: u64,
    /// Sent to the treasury ATA at settlement.
    pub protocol_fee: u64,
    /// Held in the vault until the KOL claims it.
    pub kol_fee: u64,
    pub kol_fee_claimed: bool,
    pub bump: u8,
    pub vault_bump: u8,
    /// Copied from the config at create. Settle and void use these, never the
    /// live config, so update_config never changes an open battle's rules.
    pub protocol_fee_bps: u16,
    pub kol_fee_bps: u16,
    pub settle_window_secs: u32,
    pub void_grace_secs: u32,
    pub unique_price: bool,
    #[max_len(SLUG_MAX_LEN)]
    pub slug: String,
}

/// A user's stake in one battle. PDA `["position", battle, user]`.
/// A user may hold both sides.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub battle: Pubkey,
    pub user: Pubkey,
    pub ride_amount: u64,
    pub fade_amount: u64,
    pub claimed: bool,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Default, Debug, PartialEq)]
pub struct UpdateConfigArgs {
    pub admin: Option<Pubkey>,
    pub treasury: Option<Pubkey>,
    pub protocol_fee_bps: Option<u16>,
    pub kol_fee_bps: Option<u16>,
    pub settle_window_secs: Option<u32>,
    pub void_grace_secs: Option<u32>,
    pub min_bet: Option<u64>,
    pub paused: Option<bool>,
    pub unique_price: Option<bool>,
}
