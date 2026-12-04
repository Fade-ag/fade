use std::cmp::Ordering;

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::get_associated_token_address,
    token::{Mint, Token, TokenAccount},
};
use pyth_solana_receiver_sdk::price_update::{PriceUpdateV2, VerificationLevel};

use crate::{
    constants::*,
    error::FadeError,
    events::{BattleSettled, BattleVoided},
    instructions::vault::transfer_from_vault,
    math::{compare_prices, compute_rake},
    state::{Battle, Config},
};

#[derive(Accounts)]
pub struct SettleBattle<'info> {
    #[account(mut, seeds = [BATTLE_SEED, battle.slug.as_bytes()], bump = battle.bump)]
    pub battle: Box<Account<'info, Battle>>,
    #[account(mut, seeds = [VAULT_SEED, battle.key().as_ref()], bump = battle.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = usdc_mint @ FadeError::InvalidMint
    )]
    pub config: Box<Account<'info, Config>>,
    /// Pyth receiver `PriceUpdateV2`. `Account` enforces owner == the Pyth
    /// receiver program (rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ) and the
    /// Anchor discriminator. Works with both sponsored price feed accounts and
    /// ephemeral accounts posted from a Hermes update.
    pub price_update: Box<Account<'info, PriceUpdateV2>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(
        mut,
        address = get_associated_token_address(&config.treasury, &config.usdc_mint)
            @ FadeError::InvalidTreasuryAccount
    )]
    pub treasury_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Permissionless. Settles a two-sided battle with a fully verified Pyth price
/// published in [expiry_ts, expiry_ts + settle_window_secs]. With
/// `unique_price` the update must also be the first one at or after expiry
/// (prev_publish_time < expiry_ts), so a settler cannot pick among the updates
/// in the window. Window, price rule and fees come from the battle's copy, not
/// the config.
pub fn handle_settle_battle(ctx: Context<SettleBattle>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let battle = &ctx.accounts.battle;
    require!(battle.status == STATUS_OPEN, FadeError::BattleNotOpen);
    require!(now >= battle.expiry_ts, FadeError::BattleNotExpired);
    require!(
        battle.ride_pool > 0 && battle.fade_pool > 0,
        FadeError::OneSidedPool
    );

    let update = &ctx.accounts.price_update;
    let msg = &update.price_message;
    require!(msg.feed_id == battle.feed_id, FadeError::WrongPriceFeed);
    require!(
        update.verification_level == VerificationLevel::Full,
        FadeError::PriceNotFullyVerified
    );
    require!(msg.publish_time >= battle.expiry_ts, FadeError::PriceBeforeExpiry);
    let window_end = battle
        .expiry_ts
        .checked_add(i64::from(battle.settle_window_secs))
        .ok_or(FadeError::MathOverflow)?;
    require!(msg.publish_time <= window_end, FadeError::PriceAfterWindow);
    if battle.unique_price {
        // Same rule as EVM parsePriceFeedUpdatesUnique: the previous update for this
        // feed was published before expiry, so this is the first one at or after it.
        require!(
            msg.prev_publish_time < battle.expiry_ts,
            FadeError::PriceNotFirstAfterExpiry
        );
    }

    let (price, expo, publish_time) = (msg.price, msg.exponent, msg.publish_time);
    let ordering = compare_prices(price, expo, battle.target_price, battle.target_expo)?;
    let ride_wins = match ordering {
        Ordering::Equal => None,
        Ordering::Greater => Some(battle.direction == DIRECTION_ABOVE),
        Ordering::Less => Some(battle.direction == DIRECTION_BELOW),
    };

    let battle_key = battle.key();
    let Some(ride_wins) = ride_wins else {
        // Exact tie: void with full refunds, no rake.
        let battle = &mut ctx.accounts.battle;
        battle.status = STATUS_VOID;
        battle.outcome = OUTCOME_NONE;
        battle.settle_price = price;
        battle.settle_expo = expo;
        battle.settle_publish_time = publish_time;
        emit!(BattleVoided {
            battle: battle_key,
            reason: VOID_REASON_TIE,
        });
        return Ok(());
    };

    let total = battle
        .ride_pool
        .checked_add(battle.fade_pool)
        .ok_or(FadeError::MathOverflow)?;
    let losing = if ride_wins { battle.fade_pool } else { battle.ride_pool };
    let rake = compute_rake(total, losing, battle.protocol_fee_bps, battle.kol_fee_bps)?;

    if rake.protocol_fee > 0 {
        transfer_from_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.usdc_mint,
            ctx.accounts.treasury_token.to_account_info(),
            &ctx.accounts.battle,
            rake.protocol_fee,
        )?;
    }

    let battle = &mut ctx.accounts.battle;
    battle.status = STATUS_SETTLED;
    battle.outcome = if ride_wins { OUTCOME_RIDE } else { OUTCOME_FADE };
    battle.settle_price = price;
    battle.settle_expo = expo;
    battle.settle_publish_time = publish_time;
    battle.payout_pool = rake.payout_pool;
    battle.protocol_fee = rake.protocol_fee;
    battle.kol_fee = rake.kol_fee;

    emit!(BattleSettled {
        battle: battle_key,
        outcome: battle.outcome,
        settle_price: price,
        settle_expo: expo,
        settle_publish_time: publish_time,
        ride_pool: battle.ride_pool,
        fade_pool: battle.fade_pool,
        payout_pool: rake.payout_pool,
        protocol_fee: rake.protocol_fee,
        kol_fee: rake.kol_fee,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct VoidBattle<'info> {
    #[account(mut, seeds = [BATTLE_SEED, battle.slug.as_bytes()], bump = battle.bump)]
    pub battle: Account<'info, Battle>,
}

/// Permissionless. Voids an open battle that expired one-sided, or that nobody
/// settled within the battle's `void_grace_secs` after expiry. Everyone is
/// refunded in full.
pub fn handle_void_battle(ctx: Context<VoidBattle>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let battle = &mut ctx.accounts.battle;
    require!(battle.status == STATUS_OPEN, FadeError::BattleNotOpen);

    let one_sided = battle.ride_pool == 0 || battle.fade_pool == 0;
    let grace_end = battle
        .expiry_ts
        .checked_add(i64::from(battle.void_grace_secs))
        .ok_or(FadeError::MathOverflow)?;
    let reason = if now >= battle.expiry_ts && one_sided {
        VOID_REASON_ONE_SIDED
    } else if now >= grace_end {
        VOID_REASON_GRACE_EXPIRED
    } else {
        return err!(FadeError::VoidNotAllowed);
    };

    battle.status = STATUS_VOID;
    battle.outcome = OUTCOME_NONE;
    emit!(BattleVoided {
        battle: battle.key(),
        reason,
    });
    Ok(())
}
