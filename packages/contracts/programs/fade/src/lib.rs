//! FADE: Crypto Twitter KOL price calls as parimutuel USDC pools.
//!
//! Users bet RIDE (the call is right) or FADE (it's wrong). A fully verified
//! Pyth price published in [expiry_ts, expiry_ts + settle_window_secs] settles
//! the battle and winners split the pot minus a rake capped at the losing pool.
//! With `unique_price` only the first update at or after expiry is accepted
//! (prev_publish_time < expiry_ts <= publish_time). Fees, settle window, void
//! grace and unique_price are copied from the config into each battle at
//! create, so update_config never changes an open battle. Only the admin
//! assigns a battle's KOL wallet.
//!
//! Vault accounting: at settlement the protocol fee leaves the vault for the
//! treasury ATA; the KOL fee stays in the vault until `claim_kol_fees`.
//! Payouts floor, so up to one base unit per winning position (dust) is never
//! paid out and stays in the vault permanently.
#![allow(clippy::result_large_err)]

pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod math;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("5t74xafsmNBxRch5pczSey9HvBfD3Qu9qsV3c2e9fbQo");

#[program]
pub mod fade {
    use super::*;

    /// One-time setup. The signer (the program upgrade authority) becomes admin.
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        protocol_fee_bps: u16,
        kol_fee_bps: u16,
        settle_window_secs: u32,
        void_grace_secs: u32,
        min_bet: u64,
        unique_price: bool,
    ) -> Result<()> {
        instructions::admin::handle_initialize_config(
            ctx,
            protocol_fee_bps,
            kol_fee_bps,
            settle_window_secs,
            void_grace_secs,
            min_bet,
            unique_price,
        )
    }

    /// Admin only. `None` fields are left unchanged. Existing battles keep the
    /// fees, window, grace and price rule they copied at create.
    pub fn update_config(ctx: Context<UpdateConfig>, args: UpdateConfigArgs) -> Result<()> {
        instructions::admin::handle_update_config(ctx, args)
    }

    /// The battle starts with no KOL wallet; only the admin sets it (`set_kol_wallet`).
    #[allow(clippy::too_many_arguments)]
    pub fn create_battle(
        ctx: Context<CreateBattle>,
        slug: String,
        feed_id: [u8; 32],
        target_price: i64,
        target_expo: i32,
        direction: u8,
        close_ts: i64,
        expiry_ts: i64,
    ) -> Result<()> {
        instructions::battle::handle_create_battle(
            ctx,
            slug,
            feed_id,
            target_price,
            target_expo,
            direction,
            close_ts,
            expiry_ts,
        )
    }

    /// side: 1 = Ride, 2 = Fade. Amount in USDC base units.
    pub fn place_bet(ctx: Context<PlaceBet>, side: u8, amount: u64) -> Result<()> {
        instructions::battle::handle_place_bet(ctx, side, amount)
    }

    pub fn settle_battle(ctx: Context<SettleBattle>) -> Result<()> {
        instructions::settle::handle_settle_battle(ctx)
    }

    pub fn void_battle(ctx: Context<VoidBattle>) -> Result<()> {
        instructions::settle::handle_void_battle(ctx)
    }

    pub fn claim_payout(ctx: Context<ClaimPayout>) -> Result<()> {
        instructions::claim::handle_claim_payout(ctx)
    }

    pub fn set_kol_wallet(ctx: Context<SetKolWallet>, kol_wallet: Pubkey) -> Result<()> {
        instructions::admin::handle_set_kol_wallet(ctx, kol_wallet)
    }

    pub fn claim_kol_fees(ctx: Context<ClaimKolFees>) -> Result<()> {
        instructions::claim::handle_claim_kol_fees(ctx)
    }
}
