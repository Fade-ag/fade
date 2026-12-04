use anchor_lang::prelude::*;

#[event]
pub struct ConfigUpdated {
    pub admin: Pubkey,
    pub treasury: Pubkey,
    pub protocol_fee_bps: u16,
    pub kol_fee_bps: u16,
    pub settle_window_secs: u32,
    pub void_grace_secs: u32,
    pub min_bet: u64,
    pub paused: bool,
    pub unique_price: bool,
}

#[event]
pub struct BattleCreated {
    pub battle: Pubkey,
    pub slug: String,
    pub creator: Pubkey,
    pub feed_id: [u8; 32],
    pub target_price: i64,
    pub target_expo: i32,
    pub direction: u8,
    pub close_ts: i64,
    pub expiry_ts: i64,
    /// Copied from the config; fixed for this battle.
    pub protocol_fee_bps: u16,
    pub kol_fee_bps: u16,
    pub settle_window_secs: u32,
    pub void_grace_secs: u32,
    pub unique_price: bool,
}

#[event]
pub struct BetPlaced {
    pub battle: Pubkey,
    pub user: Pubkey,
    pub side: u8,
    pub amount: u64,
    pub ride_pool: u64,
    pub fade_pool: u64,
}

#[event]
pub struct BattleSettled {
    pub battle: Pubkey,
    pub outcome: u8,
    pub settle_price: i64,
    pub settle_expo: i32,
    pub settle_publish_time: i64,
    pub ride_pool: u64,
    pub fade_pool: u64,
    pub payout_pool: u64,
    pub protocol_fee: u64,
    pub kol_fee: u64,
}

#[event]
pub struct BattleVoided {
    pub battle: Pubkey,
    /// 0 = one-sided pool, 1 = grace period expired, 2 = exact price tie.
    pub reason: u8,
}

#[event]
pub struct PayoutClaimed {
    pub battle: Pubkey,
    pub user: Pubkey,
    pub amount: u64,
    /// true when the battle was void and this is a refund.
    pub refund: bool,
}

#[event]
pub struct KolWalletSet {
    pub battle: Pubkey,
    pub kol_wallet: Pubkey,
}

#[event]
pub struct KolFeesClaimed {
    pub battle: Pubkey,
    pub kol: Pubkey,
    pub amount: u64,
}
